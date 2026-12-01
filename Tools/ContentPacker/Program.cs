using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using CardioSimulator.Core.Data;
using CardioSimulator.Core.Domain;

// Offline packer for the encrypted content packs. See ContentPacker.csproj for usage.

if (args.Length == 0 || args.Contains("-h") || args.Contains("--help"))
{
    PrintUsage();
    return 2;
}

try
{
    switch (args[0].ToLowerInvariant())
    {
        case "pack" when args.Length == 3:
            return Pack(input: args[1], output: args[2]);

        case "binarize" when args.Length == 3:
            return Binarize(srcDir: args[1], dstDir: args[2]);

        case "pack-dir" when args.Length is 3 or 5:
            return PackDir(
                srcDir: args[1],
                output: args[2],
                manifestOverride: ManifestOptionValue(args));

        case "repack" when args.Length == 3:
            return Repack(input: args[1], output: args[2]);

        case "prune" when args.Length == 4:
            return Prune(input: args[1], output: args[2], idsArg: args[3]);

        case "add" when args.Length == 5:
            return Add(target: args[1], source: args[2], output: args[3], idsArg: args[4]);

        case "apply-acronyms" when args.Length == 4:
            return ApplyAcronyms(input: args[1], mapPath: args[2], output: args[3]);

        case "stamp-revisions" when args.Length >= 2:
            return StampRevisions(args);

        case "verify" when args.Length == 2:
            return Verify(pack: args[1]);

        case "cat" when args.Length == 3:
            return Cat(pack: args[1], entry: args[2]);

        case "inspect-pathologies" when args.Length == 2:
            return InspectPathologies(pack: args[1]);

        case "inspect-courses" when args.Length == 2:
            return InspectCourses(pack: args[1]);

        case "list-course-pathologies" when args.Length is 2 or 3:
            return ListCoursePathologies(coursePack: args[1], outputPath: args.Length == 3 ? args[2] : null);

        case "subset" when args.Length == 4:
            return Subset(input: args[1], output: args[2], idsArg: args[3]);

        default:
            PrintUsage();
            return 2;
    }
}
catch (Exception ex)
{
    Console.Error.WriteLine($"ERROR: {ex.Message}");
    return 1;
}

// ── repack: migrate an existing pack to the current container format ─────────────
//
// Copies every entry verbatim from one pack into a new one, so a legacy CSP1 pack becomes a lazily
// readable CSP2 pack without needing the original master data. Entry bytes are untouched — the
// waveforms are byte-for-byte identical, only the container changes.
static int Repack(string input, string output)
{
    if (!File.Exists(input))
    {
        Console.Error.WriteLine($"Input not found: {input}");
        return 1;
    }

    var magic = new byte[4];
    using (var probe = File.OpenRead(input)) { probe.ReadExactly(magic); }
    Console.WriteLine($"Input pack:  {input} ({new FileInfo(input).Length:N0} bytes, {Encoding.ASCII.GetString(magic)})");

    int count;
    // Reading a CSP1 input still costs ~2x its size here; that is the format being escaped, and this
    // is an offline tool on a build machine. The OUTPUT is streamed, so it has no size ceiling.
    using (var src = EncryptedArchive.Open(input))
    using (var packFile = new FileStream(output, FileMode.Create, FileAccess.ReadWrite, FileShare.None))
    using (var packStream = ContentCrypto.CreateEncryptingWrite(packFile, leaveOpen: true))
    {
        using var zip = new ZipArchive(packStream, ZipArchiveMode.Create, leaveOpen: true);
        var paths = src.EntryPaths.ToList();
        count = 0;
        foreach (var path in paths)
        {
            if (src.ReadPath(path) is not { } bytes) continue; // directory entry
            WriteZipEntry(zip, path, bytes);
            count++;
            if (count % 5000 == 0) Console.WriteLine($"  … {count:N0} entries repacked");
        }
    }
    Console.WriteLine($"Wrote pack:  {output} ({new FileInfo(output).Length:N0} bytes, {count:N0} entries)");

    using var verify = EncryptedArchive.Open(output);
    Console.WriteLine($"Verified:    decrypts to {verify.EntryPaths.Count():N0} entries.");
    return 0;
}

// ── apply-acronyms: tag an existing pathology pack with canonical taxonomy acronyms ──
//
// Reads a TSV map (<id>\t<acronym> per line; blank / '#' lines skipped), then writes a new pack in
// which the manifest entries and each named <id>.dat header carry `acronym:`. Every other entry is
// copied verbatim; waveform values are preserved (the .dat is parse→re-serialize round-tripped). Ids
// not in the map are untouched; map ids with no matching .dat are warned about. Reuses the same crypto
// + parser as the runtime, so the output is guaranteed loadable (round-trip verified at the end).
static int ApplyAcronyms(string input, string mapPath, string output)
{
    if (!File.Exists(input)) { Console.Error.WriteLine($"Input not found: {input}"); return 1; }
    if (!File.Exists(mapPath)) { Console.Error.WriteLine($"Map not found: {mapPath}"); return 1; }

    var map = LoadAcronymMap(mapPath);
    Console.WriteLine($"Input pack:  {input} ({new FileInfo(input).Length:N0} bytes)");
    Console.WriteLine($"Acronym map: {map.Count} id→acronym pairs");

    // Streamed one entry at a time so a multi-GB / 45k-record master never lands in memory at once
    // (CSP2 packs decode lazily). Only the manifest is read up front — for its lead order and to write
    // the tagged copy first — everything else is read → tagged → written in a single pass.
    int taggedManifest = 0, taggedDat = 0, processed = 0;
    var seenIds = new HashSet<string>(StringComparer.Ordinal);

    using (var src = EncryptedArchive.Open(input))
    {
        var manifestPath = src.EntryPaths.FirstOrDefault(p =>
            Path.GetFileName(p).Equals("manifest.txt", StringComparison.OrdinalIgnoreCase));
        if (manifestPath is null || src.ReadPath(manifestPath) is not { } manifestBytes)
        {
            Console.Error.WriteLine("Input pack has no manifest.txt");
            return 1;
        }
        var manifest = PathologyParser.ParseManifest(Encoding.UTF8.GetString(manifestBytes));
        IReadOnlyList<Lead> leadOrder = manifest.LeadOrder.Count > 0 ? manifest.LeadOrder : Leads.All;

        var tagPath = output;
        using var packFile = new FileStream(tagPath, FileMode.Create, FileAccess.ReadWrite, FileShare.None);
        using var packStream = ContentCrypto.CreateEncryptingWrite(packFile, leaveOpen: true);
        using var zip = new ZipArchive(packStream, ZipArchiveMode.Create, leaveOpen: true);

        // Tagged manifest first.
        var updatedEntries = manifest.Entries
            .Select(e => map.TryGetValue(e.Id, out var a) ? e with { Acronyms = a } : e)
            .ToList();
        taggedManifest = updatedEntries.Count(e => e.AcronymList.Count > 0);
        WriteZipEntry(zip, manifestPath,
            new UTF8Encoding(false).GetBytes(PathologyParser.SerializeManifest(manifest with { Entries = updatedEntries })));

        // Then stream every other entry, tagging .dat headers as they pass through.
        foreach (var path in src.EntryPaths)
        {
            if (path == manifestPath) continue;
            if (src.ReadPath(path) is not { } data) continue; // directory entry
            var payload = data;
            var name = Path.GetFileName(path);

            if (name.EndsWith(".dat", StringComparison.OrdinalIgnoreCase))
            {
                var id = name[..^4];
                seenIds.Add(id);
                if (map.TryGetValue(id, out var acr))
                {
                    var file = PathologyParser.ParsePathology(data) with { Acronyms = acr };
                    // Preserve the record's original encoding. Some records have samples outside the
                    // 16-bit range and were kept as TEXT (CSD1 can't delta-encode them) — re-serialize
                    // those as text, and binary records as binary, so no record ever fails to encode.
                    payload = PathologyParser.HasBinaryMagic(data)
                        ? PathologyParser.SerializePathologyBytes(file, leadOrder)
                        : new UTF8Encoding(false).GetBytes(PathologyParser.SerializePathology(file, leadOrder));
                    taggedDat++;
                }
            }
            WriteZipEntry(zip, path, payload);
            if (++processed % 5000 == 0) Console.WriteLine($"  … {processed:N0} entries streamed");
        }
    }

    var mapIdsMissing = map.Keys.Count(id => !seenIds.Contains(id));
    if (mapIdsMissing > 0)
        Console.WriteLine($"Note: {mapIdsMissing:N0} of {map.Count:N0} map ids are not in this pack (expected when applying a master map to a subset).");
    Console.WriteLine($"Tagged {taggedManifest} manifest entries, {taggedDat} .dat headers.");
    Console.WriteLine($"Wrote pack:  {output} ({new FileInfo(output).Length:N0} bytes)");

    // Round-trip verify via the exact runtime read path.
    using var verify = EncryptedPathologySource.Open(output);
    var vm = verify.ReadManifest();
    var withAcronym = vm?.Entries.Count(e => e.AcronymList.Count > 0) ?? 0;
    Console.WriteLine($"Verified:    {withAcronym} manifest entries carry an acronym; {verify.ListPathologies().Count} .dat entries total.");
    return 0;
}

// id → acronym list. The TSV value may be a single code or a comma-separated list ("SB,LVH,TWC");
// the first is the primary diagnosis.
static Dictionary<string, IReadOnlyList<string>> LoadAcronymMap(string path)
{
    var map = new Dictionary<string, IReadOnlyList<string>>(StringComparer.Ordinal);
    foreach (var raw in File.ReadAllLines(path))
    {
        var line = raw.Trim();
        if (line.Length == 0 || line[0] == '#') continue;
        var parts = line.Split('\t');
        if (parts.Length < 2) continue;
        var id = parts[0].Trim();
        var acronyms = parts[1].Split(',').Select(a => a.Trim()).Where(a => a.Length > 0).ToList();
        if (id.Length > 0 && acronyms.Count > 0) map[id] = acronyms;
    }
    return map;
}

// ── stamp-revisions: give every rhythm a short content id in a `revision:` field ──
//
// Writes `revision:<value>` into each rhythm's manifest line and into its <id>.dat header, so two
// packs can be compared rhythm by rhythm to see which waveforms actually changed. The value defaults
// to the first 6 hex characters of SHA-256 over that rhythm's own unstamped bytes, which makes it
// idempotent (re-running yields the same value), sensitive to any edit of that rhythm, and identical
// for the same rhythm in every pack built from one master. A 6-char value is NOT unique across a
// dataset (~61 colliding pairs in 45k rhythms) — a revision identifies a version of ONE rhythm and is
// always read together with the rhythm id, which never changes.
//
// Unlike apply-acronyms this never parses a rhythm: the manifest is edited as text and a CSD1 .dat has
// only its length-prefixed header string rewritten, so waveform bytes are copied untouched. That is
// what lets the field exist before the runtime parser knows the key (both parsers ignore unknown
// header keys, so the data stays loadable today) — but note any step that re-serializes a rhythm
// (binarize / pack / apply-acronyms, or saving in the app) drops it, so stamp last.
static int StampRevisions(string[] args)
{
    string? input = null, output = null, flatValue = null, mapPath = null, reportPath = null;
    var length = 6;
    var dryRun = false;

    for (var i = 1; i < args.Length; i++)
    {
        var a = args[i];
        switch (a.ToLowerInvariant())
        {
            case "--length" when i + 1 < args.Length:
                if (!int.TryParse(args[++i], out length) || length is < 4 or > 64)
                {
                    Console.Error.WriteLine("--length must be an integer between 4 and 64.");
                    return 2;
                }
                break;
            case "--value" when i + 1 < args.Length: flatValue = args[++i].Trim(); break;
            case "--map" when i + 1 < args.Length: mapPath = args[++i]; break;
            case "--report" when i + 1 < args.Length: reportPath = args[++i]; break;
            case "--dry-run": dryRun = true; break;
            default:
                if (a.StartsWith("--", StringComparison.Ordinal))
                {
                    Console.Error.WriteLine($"Unknown option: {a}");
                    return 2;
                }
                if (input is null) input = a;
                else if (output is null) output = a;
                else { Console.Error.WriteLine($"Unexpected argument: {a}"); return 2; }
                break;
        }
    }

    if (input is null)
    {
        Console.Error.WriteLine("Usage: stamp-revisions <in.pak> <out.pak> [--length 6] [--value V | --map F] [--report F] [--dry-run]");
        return 2;
    }
    if (!File.Exists(input)) { Console.Error.WriteLine($"Input not found: {input}"); return 1; }
    if (!dryRun && output is null)
    {
        Console.Error.WriteLine("An output pack is required (or pass --dry-run to only report).");
        return 2;
    }
    if (output is not null && string.Equals(Path.GetFullPath(input), Path.GetFullPath(output), StringComparison.OrdinalIgnoreCase))
    { Console.Error.WriteLine("Output must differ from input."); return 1; }
    if (flatValue is not null && mapPath is not null)
    { Console.Error.WriteLine("--value and --map are mutually exclusive."); return 2; }
    if (flatValue is { Length: 0 })
    { Console.Error.WriteLine("--value must not be empty."); return 2; }

    var map = mapPath is null ? null : LoadRevisionMap(mapPath);
    Console.WriteLine($"Input pack:  {input} ({new FileInfo(input).Length:N0} bytes)");
    Console.WriteLine(flatValue is not null
        ? $"Revision:    fixed value '{flatValue}' for every rhythm"
        : map is not null
            ? $"Revision:    {map.Count:N0} id→revision pair(s) from {mapPath}"
            : $"Revision:    SHA-256 content hash, {length} hex chars");
    if (dryRun) Console.WriteLine("Mode:        dry run (nothing is written but the report)");

    var revisions = new Dictionary<string, string>(StringComparer.Ordinal);
    var rows = new List<(string Id, string Old, string New, string Status)>();
    int datTotal = 0, same = 0, changed = 0, fresh = 0, notInMap = 0;

    using (var src = EncryptedArchive.Open(input))
    {
        var manifestPath = src.EntryPaths.FirstOrDefault(p =>
            Path.GetFileName(p).Equals("manifest.txt", StringComparison.OrdinalIgnoreCase));
        if (manifestPath is null || src.ReadPath(manifestPath) is not { } manifestBytes)
        {
            Console.Error.WriteLine("Input pack has no manifest.txt");
            return 1;
        }

        // One streaming pass: each .dat is read, hashed and re-headered as it goes, so a multi-GB pack
        // never lands in memory. The manifest is written LAST, once every rhythm's revision is known —
        // entry order inside a pack is cosmetic (the runtime looks entries up by name).
        FileStream? packFile = null;
        Stream? packStream = null;
        ZipArchive? zip = null;
        try
        {
            if (!dryRun)
            {
                packFile = new FileStream(output!, FileMode.Create, FileAccess.ReadWrite, FileShare.None);
                packStream = ContentCrypto.CreateEncryptingWrite(packFile, leaveOpen: true);
                zip = new ZipArchive(packStream, ZipArchiveMode.Create, leaveOpen: true);
            }

            var processed = 0;
            foreach (var path in src.EntryPaths)
            {
                if (path == manifestPath) continue;
                if (src.ReadPath(path) is not { } data) continue; // directory entry
                var name = Path.GetFileName(path);
                var payload = data;

                if (name.EndsWith(".dat", StringComparison.OrdinalIgnoreCase))
                {
                    datTotal++;
                    var id = name[..^4];
                    var (unstamped, old) = StripRevision(data);
                    var next = flatValue
                        ?? (map is not null
                            ? (map.TryGetValue(id, out var mapped) ? mapped : null)
                            : ShortHash(unstamped, length));

                    if (next is null)
                    {
                        notInMap++; // no revision for this id: the entry is copied exactly as it was
                    }
                    else
                    {
                        revisions[id] = next;
                        if (old == next) { same++; }
                        else
                        {
                            payload = WithRevision(unstamped, next);
                            if (old is null) fresh++; else changed++;
                        }
                        rows.Add((id, old ?? "", next, old is null ? "new" : old == next ? "same" : "changed"));
                    }
                }

                if (zip is not null) WriteZipEntry(zip, path, payload);
                if (++processed % 5000 == 0) Console.WriteLine($"  … {processed:N0} entries streamed");
            }

            var stampedManifest = StampManifestRevisions(
                Encoding.UTF8.GetString(manifestBytes), revisions, out var manifestStamped, out var manifestMissing);
            if (zip is not null)
                WriteZipEntry(zip, manifestPath, new UTF8Encoding(false).GetBytes(stampedManifest));
            Console.WriteLine($"Manifest:    {manifestStamped:N0} line(s) carry a revision"
                + (manifestMissing > 0 ? $"; {manifestMissing:N0} left unstamped (no .dat in pack)" : ""));
        }
        finally
        {
            zip?.Dispose();
            packStream?.Dispose();
            packFile?.Dispose();
        }
    }

    // Per-rhythm report, so the values can be eyeballed (and diffed against a later run) before any
    // pack is replaced.
    var report = reportPath ?? Path.ChangeExtension(output ?? input, null) + ".revisions.tsv";
    using (var w = new StreamWriter(report, false, new UTF8Encoding(false)))
    {
        w.Write("id\told_revision\tnew_revision\tstatus\n");
        foreach (var (id, old, next, status) in rows) w.Write($"{id}\t{old}\t{next}\t{status}\n");
    }

    var shared = revisions.Count - revisions.Values.Distinct(StringComparer.Ordinal).Count();
    Console.WriteLine($"Rhythms:     {datTotal:N0} .dat — {fresh:N0} newly stamped, {changed:N0} revision changed, "
        + $"{same:N0} already current" + (notInMap > 0 ? $", {notInMap:N0} not in map (untouched)" : ""));
    if (shared > 0)
        Console.WriteLine($"             {shared:N0} id(s) share a value with another rhythm — expected at "
            + $"{length} chars; a revision is only meaningful together with its rhythm id.");
    Console.WriteLine($"Report:      {report}");

    if (dryRun)
    {
        Console.WriteLine("Dry run: no pack written.");
        return 0;
    }
    Console.WriteLine($"Wrote pack:  {output} ({new FileInfo(output!).Length:N0} bytes)");

    // Round-trip verify through the exact runtime read path, plus a raw check that the field really is
    // in the bytes (the parser ignores the unknown key, so parsing alone would not prove it).
    using var verify = EncryptedPathologySource.Open(output!);
    var vm = verify.ReadManifest();
    var ids = verify.ListPathologies();
    var sampleId = rows.Count > 0 ? rows[0].Id : ids.FirstOrDefault();
    var sampleParses = sampleId is null || verify.ReadPathology(sampleId) is not null;

    using var raw = EncryptedArchive.Open(output!);
    var manifestWithRevision = (raw.ReadByNameText("manifest.txt") ?? string.Empty)
        .Split('\n')
        .Count(l => l.StartsWith("pathology:", StringComparison.Ordinal) && l.Contains(";revision:", StringComparison.Ordinal));
    var sampleRevision = sampleId is not null && raw.ReadByName(sampleId + ".dat") is { } sampleBytes
        ? StripRevision(sampleBytes).Old
        : null;

    Console.WriteLine($"Verified:    {vm?.Entries.Count ?? 0} manifest entries ({manifestWithRevision:N0} with revision); "
        + $"{ids.Count} .dat; sample '{sampleId}' parses: {sampleParses}, revision: {sampleRevision ?? "MISSING"}");
    return sampleParses && (rows.Count == 0 || sampleRevision is not null) ? 0 : 1;
}

// id → revision. TSV/whitespace separated, '#' comments and blank lines skipped. Ids absent from the
// map keep whatever they already carry.
static Dictionary<string, string> LoadRevisionMap(string path)
{
    var map = new Dictionary<string, string>(StringComparer.Ordinal);
    foreach (var raw in File.ReadAllLines(path))
    {
        var line = raw.Trim();
        if (line.Length == 0 || line[0] == '#') continue;
        var parts = line.Split('\t', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length < 2) parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length < 2) continue;
        var id = parts[0].Trim();
        var revision = parts[1].Trim();
        if (id.Length > 0 && revision.Length > 0) map[id] = revision;
    }
    return map;
}

// First `length` hex chars of SHA-256 over the rhythm's unstamped bytes.
static string ShortHash(byte[] data, int length) =>
    Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant()[..length];

// Splits a .dat into its three parts so only the header text is ever rewritten:
//   CSD1 binary : [4 magic][int32 header length][header UTF-8][waveform blocks …]
//   plain text  : [optional BOM][header block up to the first blank line][the rest]
// Returns false for anything that does not look like either (left untouched by the caller).
static bool TrySplitDat(byte[] data, out bool binary, out byte[] lead, out string headerText, out byte[] tail)
{
    binary = false;
    lead = Array.Empty<byte>();
    headerText = string.Empty;
    tail = Array.Empty<byte>();
    if (data.Length == 0) return false;

    if (PathologyParser.HasBinaryMagic(data))
    {
        if (data.Length < 8) return false;
        var headerLength = BitConverter.ToInt32(data, 4);
        if (headerLength < 0 || 8L + headerLength > data.Length) return false; // null/!truncated header
        binary = true;
        lead = data[..4];
        headerText = new UTF8Encoding(false).GetString(data, 8, headerLength);
        tail = data[(8 + headerLength)..];
        return true;
    }

    var bom = data.Length >= 3 && data[0] == 0xEF && data[1] == 0xBB && data[2] == 0xBF ? 3 : 0;
    var text = new UTF8Encoding(false).GetString(data, bom, data.Length - bom);
    lead = data[..bom];
    // The header block ends at the first blank line ("\n\n" in LF text, "\n\r\n" in CRLF text).
    var lf = text.IndexOf("\n\n", StringComparison.Ordinal);
    var crlf = text.IndexOf("\n\r\n", StringComparison.Ordinal);
    var cut = lf >= 0 && crlf >= 0 ? Math.Min(lf, crlf) : Math.Max(lf, crlf);
    headerText = cut >= 0 ? text[..(cut + 1)] : text;
    tail = cut >= 0 ? new UTF8Encoding(false).GetBytes(text[(cut + 1)..]) : Array.Empty<byte>();
    return true;
}

static byte[] JoinDat(bool binary, byte[] lead, string headerText, byte[] tail)
{
    var headerBytes = new UTF8Encoding(false).GetBytes(headerText);
    using var ms = new MemoryStream();
    ms.Write(lead);
    if (binary) ms.Write(BitConverter.GetBytes(headerBytes.Length));
    ms.Write(headerBytes);
    ms.Write(tail);
    return ms.ToArray();
}

// The `revision:` a .dat header carries, or null. Also the raw check used after writing a pack.
static string? HeaderRevision(string headerText)
{
    foreach (var raw in headerText.Split('\n'))
    {
        var line = raw.TrimEnd('\r');
        if (line.StartsWith("revision:", StringComparison.Ordinal))
        {
            return line["revision:".Length..].Trim();
        }
    }
    return null;
}

static string RemoveRevisionLines(string headerText) =>
    string.Join('\n', headerText
        .Split('\n')
        .Where(l => !l.TrimEnd('\r').StartsWith("revision:", StringComparison.Ordinal)));

// (bytes as they would be without a revision line — the hashing input, so hashing is idempotent;
//  the revision currently carried, or null)
static (byte[] Unstamped, string? Old) StripRevision(byte[] data)
{
    if (!TrySplitDat(data, out var binary, out var lead, out var headerText, out var tail)) return (data, null);
    var old = HeaderRevision(headerText);
    return old is null ? (data, null) : (JoinDat(binary, lead, RemoveRevisionLines(headerText), tail), old);
}

// Appends `revision:<value>` as the last line of the header block.
static byte[] WithRevision(byte[] unstamped, string revision)
{
    if (!TrySplitDat(unstamped, out var binary, out var lead, out var headerText, out var tail)) return unstamped;
    var header = RemoveRevisionLines(headerText);
    var eol = header.Contains("\r\n", StringComparison.Ordinal) ? "\r\n" : "\n";
    if (header.Length > 0 && !header.EndsWith('\n')) header += eol;
    return JoinDat(binary, lead, header + "revision:" + revision + eol, tail);
}

// Replaces (or appends) `;revision:<value>` on every `pathology:` line. Header lines are untouched —
// the manifest's own `version:` line is the data-format version and must not be confused with this.
static string StampManifestRevisions(
    string text, IReadOnlyDictionary<string, string> revisions, out int stamped, out int missing)
{
    stamped = 0;
    missing = 0;
    var lines = text.Split('\n');
    for (var i = 0; i < lines.Length; i++)
    {
        var cr = lines[i].EndsWith('\r');
        var body = cr ? lines[i][..^1] : lines[i];
        if (!body.StartsWith("pathology:", StringComparison.Ordinal)) continue;

        var rest = body["pathology:".Length..];
        var semi = rest.IndexOf(';');
        var id = (semi >= 0 ? rest[..semi] : rest).Trim();

        var kept = string.Join(';', body.Split(';')
            .Where((field, index) => index == 0 || !field.TrimStart().StartsWith("revision:", StringComparison.Ordinal)));
        if (revisions.TryGetValue(id, out var revision)) { kept += ";revision:" + revision; stamped++; }
        else missing++;
        lines[i] = cr ? kept + "\r" : kept;
    }
    return string.Join('\n', lines);
}

// ── prune: delete named pathologies (rhythms) from a pack ─────────────────────────
//
// Removes an explicit set of pathology ids from a pack: each named <id>.dat entry is dropped and the
// manifest is rewritten without those entries (the `pathologies:` header follows automatically from
// SerializeManifest). Every surviving entry — groups.txt and the kept .dat — is copied through
// verbatim, its bytes untouched (deleted .dat are never even decrypted). Streamed one entry at a time
// like apply-acronyms, so a multi-GB master never lands in memory at once. Ids not present in the pack
// are reported. Round-trip verified via the exact runtime read path.
static int Prune(string input, string output, string idsArg)
{
    if (!File.Exists(input)) { Console.Error.WriteLine($"Input not found: {input}"); return 1; }
    if (string.Equals(Path.GetFullPath(input), Path.GetFullPath(output), StringComparison.OrdinalIgnoreCase))
    {
        Console.Error.WriteLine("Output must differ from input.");
        return 1;
    }

    var deleteIds = LoadIdList(idsArg);
    if (deleteIds.Count == 0) { Console.Error.WriteLine("No ids given to prune."); return 1; }
    Console.WriteLine($"Input pack:  {input} ({new FileInfo(input).Length:N0} bytes)");
    Console.WriteLine($"Prune list:  {deleteIds.Count} id(s)");

    var seenDatIds = new HashSet<string>(StringComparer.Ordinal);
    int keptDat = 0, droppedDat = 0, processed = 0, removedFromManifest;

    using (var src = EncryptedArchive.Open(input))
    {
        var manifestPath = src.EntryPaths.FirstOrDefault(p =>
            Path.GetFileName(p).Equals("manifest.txt", StringComparison.OrdinalIgnoreCase));
        if (manifestPath is null || src.ReadPath(manifestPath) is not { } manifestBytes)
        {
            Console.Error.WriteLine("Input pack has no manifest.txt");
            return 1;
        }
        var manifest = PathologyParser.ParseManifest(Encoding.UTF8.GetString(manifestBytes));
        var manifestIds = new HashSet<string>(manifest.Entries.Select(e => e.Id), StringComparer.Ordinal);
        var keptEntries = manifest.Entries.Where(e => !deleteIds.Contains(e.Id)).ToList();
        removedFromManifest = manifest.Entries.Count - keptEntries.Count;

        using var packFile = new FileStream(output, FileMode.Create, FileAccess.ReadWrite, FileShare.None);
        using var packStream = ContentCrypto.CreateEncryptingWrite(packFile, leaveOpen: true);
        using var zip = new ZipArchive(packStream, ZipArchiveMode.Create, leaveOpen: true);

        // Pruned manifest first (`pathologies:` count follows the surviving entries).
        WriteZipEntry(zip, manifestPath,
            new UTF8Encoding(false).GetBytes(PathologyParser.SerializeManifest(manifest with { Entries = keptEntries })));

        // Stream every other entry, dropping the deleted <id>.dat before it is even read.
        foreach (var path in src.EntryPaths)
        {
            if (path == manifestPath) continue;
            var name = Path.GetFileName(path);
            var isDat = name.EndsWith(".dat", StringComparison.OrdinalIgnoreCase);
            if (isDat)
            {
                var id = name[..^4];
                seenDatIds.Add(id);
                if (deleteIds.Contains(id)) { droppedDat++; continue; } // deleted rhythm
            }
            if (src.ReadPath(path) is not { } data) continue; // directory entry
            WriteZipEntry(zip, path, data);
            if (isDat) keptDat++;
            if (++processed % 5000 == 0) Console.WriteLine($"  … {processed:N0} entries streamed");
        }

        var missing = deleteIds
            .Where(id => !manifestIds.Contains(id) && !seenDatIds.Contains(id))
            .OrderBy(x => x, StringComparer.Ordinal).ToList();
        if (missing.Count > 0)
            Console.Error.WriteLine($"WARNING: {missing.Count} id(s) not found in pack: {string.Join(", ", missing)}");
    }

    Console.WriteLine($"Removed {removedFromManifest} manifest entr(y/ies), dropped {droppedDat} .dat; kept {keptDat} .dat.");
    Console.WriteLine($"Wrote pack:  {output} ({new FileInfo(output).Length:N0} bytes)");

    // Round-trip verify via the exact runtime read path, and prove the deleted ids are gone.
    using var verify = EncryptedPathologySource.Open(output);
    var vm = verify.ReadManifest();
    var stillThere = vm?.Entries.Count(e => deleteIds.Contains(e.Id)) ?? 0;
    Console.WriteLine($"Verified:    {vm?.Entries.Count ?? 0} manifest entries; {verify.ListPathologies().Count} .dat entries; "
        + $"{stillThere} pruned id(s) remaining.");
    return stillThere == 0 ? 0 : 1;
}

// ── subset: create a new pack keeping ONLY named pathologies ──────────────────────
//
// Extracts an explicit set of pathology ids from a pack, keeping only those <id>.dat entries
// and rewriting the manifest to list only surviving entries. Non-.dat entries (like groups.txt)
// are preserved verbatim. Dropped records are never decrypted, making this fast and low-memory.
static int Subset(string input, string output, string idsArg)
{
    if (!File.Exists(input)) { Console.Error.WriteLine($"Input not found: {input}"); return 1; }
    if (string.Equals(Path.GetFullPath(input), Path.GetFullPath(output), StringComparison.OrdinalIgnoreCase))
    {
        Console.Error.WriteLine("Output must differ from input.");
        return 1;
    }

    var keepIds = LoadIdList(idsArg);
    if (keepIds.Count == 0) { Console.Error.WriteLine("No ids given to keep."); return 1; }
    Console.WriteLine($"Input pack:  {input} ({new FileInfo(input).Length:N0} bytes)");
    Console.WriteLine($"Keep list:   {keepIds.Count} id(s)");

    var seenDatIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    int keptDat = 0, droppedDat = 0, processed = 0, keptInManifest;

    using (var src = EncryptedArchive.Open(input))
    {
        var manifestPath = src.EntryPaths.FirstOrDefault(p =>
            Path.GetFileName(p).Equals("manifest.txt", StringComparison.OrdinalIgnoreCase));
        if (manifestPath is null || src.ReadPath(manifestPath) is not { } manifestBytes)
        {
            Console.Error.WriteLine("Input pack has no manifest.txt");
            return 1;
        }
        var manifest = PathologyParser.ParseManifest(Encoding.UTF8.GetString(manifestBytes));
        var manifestIds = new HashSet<string>(manifest.Entries.Select(e => e.Id), StringComparer.OrdinalIgnoreCase);
        var keptEntries = manifest.Entries.Where(e => keepIds.Contains(e.Id)).ToList();
        keptInManifest = keptEntries.Count;

        using var packFile = new FileStream(output, FileMode.Create, FileAccess.ReadWrite, FileShare.None);
        using var packStream = ContentCrypto.CreateEncryptingWrite(packFile, leaveOpen: true);
        using var zip = new ZipArchive(packStream, ZipArchiveMode.Create, leaveOpen: true);

        // Subsetted manifest first (`pathologies:` count follows the surviving entries).
        WriteZipEntry(zip, manifestPath,
            new UTF8Encoding(false).GetBytes(PathologyParser.SerializeManifest(manifest with { Entries = keptEntries })));

        // Stream every other entry, keeping only the requested <id>.dat (and any non-.dat entries like groups.txt).
        foreach (var path in src.EntryPaths)
        {
            if (path == manifestPath) continue;
            var name = Path.GetFileName(path);
            var isDat = name.EndsWith(".dat", StringComparison.OrdinalIgnoreCase);
            if (isDat)
            {
                var id = name[..^4];
                seenDatIds.Add(id);
                if (!keepIds.Contains(id)) { droppedDat++; continue; } // dropped rhythm
            }
            if (src.ReadPath(path) is not { } data) continue; // directory entry
            WriteZipEntry(zip, path, data);
            if (isDat) keptDat++;
            if (++processed % 5000 == 0) Console.WriteLine($"  … {processed:N0} entries streamed");
        }

        var missing = keepIds
            .Where(id => !manifestIds.Contains(id) && !seenDatIds.Contains(id))
            .OrderBy(x => x, StringComparer.OrdinalIgnoreCase).ToList();
        if (missing.Count > 0)
            Console.Error.WriteLine($"WARNING: {missing.Count} id(s) in keep list not found in pack: {string.Join(", ", missing)}");
    }

    Console.WriteLine($"Kept {keptInManifest} manifest entr(y/ies), {keptDat} .dat; dropped {droppedDat} .dat.");
    Console.WriteLine($"Wrote pack:  {output} ({new FileInfo(output).Length:N0} bytes)");

    // Round-trip verify via the exact runtime read path.
    using var verify = EncryptedPathologySource.Open(output);
    var vm = verify.ReadManifest();
    var verifyDatCount = verify.ListPathologies().Count;
    Console.WriteLine($"Verified:    {vm?.Entries.Count ?? 0} manifest entries; {verifyDatCount} .dat entries.");
    return vm?.Entries.Count == keptDat && verifyDatCount == keptDat ? 0 : 1;
}

// ── list-course-pathologies: scan course pack for all referenced pathologies ───────
static int ListCoursePathologies(string coursePack, string? outputPath)
{
    if (!File.Exists(coursePack))
    {
        Console.Error.WriteLine($"Course pack not found: {coursePack}");
        return 1;
    }

    var foundIds = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
    var occurrences = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);

    void AddId(string id, string source)
    {
        id = id.Trim();
        if (id.Length == 0) return;
        foundIds.Add(id);
        if (!occurrences.TryGetValue(id, out var list))
        {
            list = new List<string>();
            occurrences[id] = list;
        }
        if (!list.Contains(source)) list.Add(source);
    }

    using (var archive = EncryptedArchive.Open(coursePack))
    {
        foreach (var path in archive.EntryPaths)
        {
            var text = archive.ReadPathText(path);
            if (string.IsNullOrEmpty(text)) continue;

            // 1. Look for XML / HTML tags: <ecg ... pathology="ecgXXXXX">, <ecgsegment ...>
            var tagRegex = new Regex(@"(?:<ecg|<ecgsegment|data-pathology=)[^>]*\bpathology\s*=\s*[""'](?<id>[^""']+)[""']", RegexOptions.IgnoreCase);
            foreach (Match m in tagRegex.Matches(text))
            {
                AddId(m.Groups["id"].Value, path);
            }

            // 2. Look for semicoloned / comma-separated pathologies: fields in manifest.txt and course.txt
            var pathRegex = new Regex(@"pathologies\s*:\s*(?<list>[^;\r\n]+)", RegexOptions.IgnoreCase);
            foreach (Match m in pathRegex.Matches(text))
            {
                var list = m.Groups["list"].Value;
                foreach (var item in list.Split(','))
                {
                    AddId(item, path);
                }
            }

            // 3. Scan for any general ecg\d{5} identifiers in the lecture files
            var ecgRegex = new Regex(@"\becg\d{5}\b", RegexOptions.IgnoreCase);
            foreach (Match m in ecgRegex.Matches(text))
            {
                AddId(m.Value, path);
            }
        }
    }

    Console.WriteLine($"Found {foundIds.Count} unique pathologies mentioned in {coursePack}:");
    foreach (var id in foundIds)
    {
        var srcList = occurrences.TryGetValue(id, out var l) ? string.Join(", ", l.Take(3)) : "";
        Console.WriteLine($"  {id,-10} [{srcList}]");
    }

    if (!string.IsNullOrWhiteSpace(outputPath))
    {
        File.WriteAllLines(outputPath, foundIds);
        Console.WriteLine($"Saved {foundIds.Count} pathology ids to: {outputPath}");
    }

    return 0;
}

// Ids to prune: either a comma-separated list ("a,b,c") or, when the arg names an existing file
// (optionally '@'-prefixed), one id per line — '#' comments and blank lines skipped, and a comma-list
// on a line is also accepted.
static HashSet<string> LoadIdList(string arg)
{
    var ids = new HashSet<string>(StringComparer.Ordinal);
    var fileArg = arg.StartsWith('@') ? arg[1..] : arg;
    IEnumerable<string> lines = File.Exists(fileArg) ? File.ReadAllLines(fileArg) : new[] { arg };
    foreach (var raw in lines)
    {
        var line = raw.Trim();
        if (line.Length == 0 || line[0] == '#') continue;
        foreach (var tok in line.Split(','))
        {
            var t = tok.Trim();
            if (t.Length > 0) ids.Add(t);
        }
    }
    return ids;
}

// ── add: graft pathologies copied from another pack ──────────────────────────────
//
// Inserts an explicit set of pathology ids from a SOURCE pack (e.g. the master All pak) into a TARGET
// pack that lacks them, writing a new OUTPUT pack. Each id's <id>.dat is copied byte-for-byte from the
// source (its CSD1 waveform is never re-encoded) and its manifest entry is copied from the source
// manifest, inserted into the target manifest in `number:` order. Ids already in the target are left
// untouched (reported); ids missing from the source are reported. Target entries stream one at a time,
// so a multi-GB target never lands in memory at once. Round-trip verified via the runtime read path.
static int Add(string target, string source, string output, string idsArg)
{
    if (!File.Exists(target)) { Console.Error.WriteLine($"Target not found: {target}"); return 1; }
    if (!File.Exists(source)) { Console.Error.WriteLine($"Source not found: {source}"); return 1; }
    if (string.Equals(Path.GetFullPath(output), Path.GetFullPath(target), StringComparison.OrdinalIgnoreCase))
    { Console.Error.WriteLine("Output must differ from target."); return 1; }

    var addIds = LoadIdList(idsArg);
    if (addIds.Count == 0) { Console.Error.WriteLine("No ids given to add."); return 1; }
    Console.WriteLine($"Target pack: {target} ({new FileInfo(target).Length:N0} bytes)");
    Console.WriteLine($"Source pack: {source} ({new FileInfo(source).Length:N0} bytes)");
    Console.WriteLine($"Add list:    {addIds.Count} id(s)");

    // Pull the wanted manifest entries + .dat bytes from the source pack.
    var addEntries = new Dictionary<string, PathologyEntry>(StringComparer.Ordinal);
    var addDat = new Dictionary<string, byte[]>(StringComparer.Ordinal);
    using (var src = EncryptedArchive.Open(source))
    {
        var srcPaths = src.EntryPaths.ToList();
        var sManPath = srcPaths.FirstOrDefault(p => Path.GetFileName(p).Equals("manifest.txt", StringComparison.OrdinalIgnoreCase));
        if (sManPath is null || src.ReadPath(sManPath) is not { } sManBytes)
        { Console.Error.WriteLine("Source pack has no manifest.txt"); return 1; }
        var sMan = PathologyParser.ParseManifest(Encoding.UTF8.GetString(sManBytes));
        foreach (var e in sMan.Entries)
        {
            if (!addIds.Contains(e.Id)) continue;
            var datPath = srcPaths.FirstOrDefault(p => Path.GetFileName(p).Equals(e.FileName, StringComparison.OrdinalIgnoreCase));
            if (datPath is null || src.ReadPath(datPath) is not { } datBytes)
            {
                Console.Error.WriteLine($"  WARN: source manifest lists '{e.Id}' but has no {e.FileName}; skipping.");
                continue;
            }
            addEntries[e.Id] = e;
            addDat[e.Id] = datBytes;
        }
    }
    var missingFromSource = addIds.Where(id => !addEntries.ContainsKey(id)).OrderBy(x => x, StringComparer.Ordinal).ToList();
    if (missingFromSource.Count > 0)
        Console.Error.WriteLine($"WARNING: {missingFromSource.Count} id(s) not found in source: {string.Join(", ", missingFromSource)}");
    if (addEntries.Count == 0) { Console.Error.WriteLine("Nothing to add."); return 1; }

    var insertedIds = new List<string>();
    int alreadyThere = 0, streamed = 0;

    using (var tgt = EncryptedArchive.Open(target))
    {
        var tManPath = tgt.EntryPaths.FirstOrDefault(p => Path.GetFileName(p).Equals("manifest.txt", StringComparison.OrdinalIgnoreCase));
        if (tManPath is null || tgt.ReadPath(tManPath) is not { } tManBytes)
        { Console.Error.WriteLine("Target pack has no manifest.txt"); return 1; }
        var tMan = PathologyParser.ParseManifest(Encoding.UTF8.GetString(tManBytes));
        var existing = new HashSet<string>(tMan.Entries.Select(e => e.Id), StringComparer.Ordinal);
        var entries = tMan.Entries.ToList();

        // Insert each new entry just before the first target entry with a greater `number:`
        // (nulls sort last), so a number-ordered manifest stays ordered.
        foreach (var e in addEntries.Values.OrderBy(e => e.Number ?? int.MaxValue).ThenBy(e => e.Id, StringComparer.Ordinal))
        {
            if (existing.Contains(e.Id)) { alreadyThere++; continue; }
            var idx = entries.FindIndex(x => (x.Number ?? int.MaxValue) > (e.Number ?? int.MaxValue));
            if (idx < 0) idx = entries.Count;
            entries.Insert(idx, e);
            existing.Add(e.Id);
            insertedIds.Add(e.Id);
        }

        using var packFile = new FileStream(output, FileMode.Create, FileAccess.ReadWrite, FileShare.None);
        using var packStream = ContentCrypto.CreateEncryptingWrite(packFile, leaveOpen: true);
        using var zip = new ZipArchive(packStream, ZipArchiveMode.Create, leaveOpen: true);

        // Merged manifest first (`pathologies:` count follows the entry list).
        WriteZipEntry(zip, tManPath, new UTF8Encoding(false).GetBytes(PathologyParser.SerializeManifest(tMan with { Entries = entries })));

        // Copy every existing non-manifest entry verbatim.
        foreach (var path in tgt.EntryPaths)
        {
            if (path == tManPath) continue;
            if (tgt.ReadPath(path) is not { } data) continue; // directory entry
            WriteZipEntry(zip, path, data);
            if (++streamed % 5000 == 0) Console.WriteLine($"  … {streamed:N0} entries streamed");
        }

        // Append the grafted .dat entries (only the ones actually inserted).
        foreach (var id in insertedIds)
            WriteZipEntry(zip, addEntries[id].FileName, addDat[id]);
    }

    if (alreadyThere > 0) Console.WriteLine($"Note: {alreadyThere} id(s) already in target, left untouched.");
    Console.WriteLine($"Inserted {insertedIds.Count} patholog(y/ies): {string.Join(", ", insertedIds)}");
    Console.WriteLine($"Wrote pack:  {output} ({new FileInfo(output).Length:N0} bytes)");

    // Round-trip verify via the exact runtime read path, and prove every added id is present + parses.
    using var verify = EncryptedPathologySource.Open(output);
    var vm = verify.ReadManifest();
    var have = new HashSet<string>(verify.ListPathologies(), StringComparer.Ordinal);
    var absent = insertedIds.Where(id => !have.Contains(id) || (vm?.Entries.All(e => e.Id != id) ?? true)).ToList();
    var sampleOk = insertedIds.Count == 0 || verify.ReadPathology(insertedIds[0]) is not null;
    Console.WriteLine($"Verified:    {vm?.Entries.Count ?? 0} manifest entries; {have.Count} .dat entries; "
        + $"{insertedIds.Count - absent.Count}/{insertedIds.Count} added id(s) present; sample parses: {sampleOk}.");
    return absent.Count == 0 && sampleOk ? 0 : 1;
}

static int Pack(string input, string output)
{
    if (!File.Exists(input))
    {
        Console.Error.WriteLine($"Input not found: {input}");
        return 1;
    }

    var zipBytes = File.ReadAllBytes(input);

    // Sanity-check that the input really is a ZIP before we encrypt it, so a mistake produces a
    // clear error now rather than an unreadable pack at runtime.
    try
    {
        using var probe = new ZipArchive(new MemoryStream(zipBytes), ZipArchiveMode.Read);
        var count = probe.Entries.Count;
        Console.WriteLine($"Input ZIP: {input} ({zipBytes.Length:N0} bytes, {count} entries)");
    }
    catch
    {
        Console.Error.WriteLine($"Input is not a valid ZIP: {input}");
        return 1;
    }

    // Compile plaintext .dat waveforms to the compact delta-binary (CSD1) format inside the ZIP
    // before encrypting. Course packs (no .dat entries) pass through byte-for-byte.
    zipBytes = ConvertPathologyDatEntries(zipBytes);

    // Stream the (already in-memory) ZIP out as a CSP2 pack.
    using (var packFile = new FileStream(output, FileMode.Create, FileAccess.ReadWrite, FileShare.None))
    using (var packStream = ContentCrypto.CreateEncryptingWrite(packFile, leaveOpen: true))
    {
        packStream.Write(zipBytes, 0, zipBytes.Length);
    }
    Console.WriteLine($"Wrote pack:  {output} ({new FileInfo(output).Length:N0} bytes)");

    // Round-trip verify: prove the runtime path can open what we just wrote.
    using var archive = EncryptedArchive.Open(output);
    var verified = archive.EntryPaths.Count();
    Console.WriteLine($"Verified:    decrypts to {verified} entries.");
    return 0;
}

// ── binarize: text .dat master → binary .dat master (one file at a time) ─────────
//
// Compiles a loose pathology dataset directory to the CSD1 delta-binary format, writing a parallel
// directory. Each .dat is converted independently so memory use is constant regardless of dataset
// size (the full ~45k-record set never lives in memory at once). manifest.txt / groups.txt and any
// other files are copied verbatim; an already-binary .dat is copied as-is (idempotent).
static int Binarize(string srcDir, string dstDir)
{
    if (!Directory.Exists(srcDir))
    {
        Console.Error.WriteLine($"Source directory not found: {srcDir}");
        return 1;
    }
    if (string.Equals(Path.GetFullPath(srcDir), Path.GetFullPath(dstDir), StringComparison.OrdinalIgnoreCase))
    {
        Console.Error.WriteLine("Destination must differ from source.");
        return 1;
    }
    Directory.CreateDirectory(dstDir);

    var files = Directory.EnumerateFiles(srcDir);
    int converted = 0, copied = 0, kept = 0;
    long rawIn = 0, rawOut = 0;
    foreach (var path in files)
    {
        var name = Path.GetFileName(path);
        var dst = Path.Combine(dstDir, name);
        if (name.EndsWith(".dat", StringComparison.OrdinalIgnoreCase))
        {
            var data = File.ReadAllBytes(path);
            if (LooksBinary(data))
            {
                File.WriteAllBytes(dst, data); // already CSD1 — copy as-is
                copied++;
                continue;
            }
            try
            {
                var file = PathologyParser.ParsePathology(data);
                var binary = PathologyParser.SerializePathologyBytes(file, file.Leads.Keys.ToList());
                File.WriteAllBytes(dst, binary);
                converted++;
                rawIn += data.Length;
                rawOut += binary.Length;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"  WARN: keeping '{name}' as text ({ex.Message})");
                File.WriteAllBytes(dst, data);
                kept++;
            }
        }
        else
        {
            File.Copy(path, dst, overwrite: true); // manifest.txt, groups.txt, aux files
            copied++;
        }

        var done = converted + kept;
        if (done > 0 && done % 5000 == 0)
        {
            Console.WriteLine($"  … {done:N0} .dat processed");
        }
    }

    Console.WriteLine(
        $"Binarized {converted:N0} .dat ({kept} kept as text, {copied} copied verbatim). " +
        $"Uncompressed .dat {rawIn:N0} -> {rawOut:N0} bytes.");
    Console.WriteLine($"Output: {dstDir}");
    return 0;
}

// ── pack-dir: build an encrypted pak straight from a loose (binary) directory ────
//
// Streams the chosen entries into a temporary ZIP on disk (so datasets far larger than 2 GB never
// need a single in-memory buffer), then encrypts that ZIP into the output pak. The set of pathologies
// is defined by a manifest: --manifest <file> selects a subset, otherwise the directory's own
// manifest.txt is used. Only <id>.dat files named by a `pathology:` line are included; groups.txt and
// the manifest itself travel with them. A .dat that is still plain text is compiled to CSD1 on the
// fly, so pack-dir is correct whether or not `binarize` was run first.
static int PackDir(string srcDir, string output, string? manifestOverride)
{
    if (!Directory.Exists(srcDir))
    {
        Console.Error.WriteLine($"Source directory not found: {srcDir}");
        return 1;
    }

    var manifestPath = manifestOverride ?? Path.Combine(srcDir, "manifest.txt");
    if (!File.Exists(manifestPath))
    {
        Console.Error.WriteLine($"Manifest not found: {manifestPath}");
        return 1;
    }

    var manifestText = File.ReadAllText(manifestPath, new UTF8Encoding(false));
    var ids = ManifestPathologyIds(manifestText);
    if (ids.Count == 0)
    {
        Console.Error.WriteLine("Manifest lists no pathologies.");
        return 1;
    }
    Console.WriteLine($"Source dir:  {srcDir}");
    Console.WriteLine($"Manifest:    {manifestPath} ({ids.Count:N0} pathologies)");

    int written = 0, converted = 0, missing = 0;
    long rawTotal = 0;

    // Zip AND encrypt in one streaming pass straight into the .pak. There is no temp plaintext ZIP
    // on disk and no whole-dataset buffer in memory at any point: each .dat is deflated into a CSP2
    // chunk and encrypted as it goes.
    using (var packFile = new FileStream(output, FileMode.Create, FileAccess.ReadWrite, FileShare.None))
    using (var packStream = ContentCrypto.CreateEncryptingWrite(packFile, leaveOpen: true))
    {
        using var zip = new ZipArchive(packStream, ZipArchiveMode.Create, leaveOpen: true);

        // manifest.txt (the selected one) and groups.txt travel with the data.
        WriteZipEntry(zip, "manifest.txt", new UTF8Encoding(false).GetBytes(manifestText));
        var groupsPath = Path.Combine(srcDir, "groups.txt");
        if (File.Exists(groupsPath))
        {
            WriteZipEntry(zip, "groups.txt", File.ReadAllBytes(groupsPath));
        }

        foreach (var id in ids)
        {
            var datPath = Path.Combine(srcDir, id + ".dat");
            if (!File.Exists(datPath))
            {
                missing++;
                if (missing <= 10) Console.Error.WriteLine($"  WARN: missing {id}.dat");
                continue;
            }
            var data = File.ReadAllBytes(datPath);
            if (!LooksBinary(data))
            {
                // Compile text → CSD1 on the fly (pack-dir works on a text master too).
                try
                {
                    var file = PathologyParser.ParsePathology(data);
                    data = PathologyParser.SerializePathologyBytes(file, file.Leads.Keys.ToList());
                    converted++;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"  WARN: {id}.dat kept as text ({ex.Message})");
                }
            }
            WriteZipEntry(zip, id + ".dat", data);
            rawTotal += data.Length;
            written++;
            if (written % 5000 == 0) Console.WriteLine($"  … {written:N0} .dat packed");
        }
    }

    if (missing > 10) Console.Error.WriteLine($"  WARN: {missing:N0} .dat total were missing.");
    Console.WriteLine(
        $"Packed {written:N0} .dat ({converted:N0} compiled on the fly); " +
        $"uncompressed {rawTotal:N0} bytes -> {new FileInfo(output).Length:N0} bytes encrypted.");

    // Round-trip verify: prove the runtime path can open what we just wrote.
    using var archive = EncryptedArchive.Open(output);
    Console.WriteLine($"Verified:    decrypts to {archive.EntryPaths.Count():N0} entries.");
    return 0;
}

// --manifest <file> may appear as args[3]/args[4]; returns the value or null.
static string? ManifestOptionValue(string[] args) =>
    args.Length == 5 && string.Equals(args[3], "--manifest", StringComparison.OrdinalIgnoreCase)
        ? args[4]
        : null;

// True if the bytes begin with the CSD1 magic (already delta-binary).
static bool LooksBinary(byte[] data) =>
    data.Length >= 4 && data[0] == (byte)'C' && data[1] == (byte)'S' && data[2] == (byte)'D' && data[3] == (byte)'1';

// Ids named by `pathology:<id>` manifest lines, in manifest order, de-duplicated.
static List<string> ManifestPathologyIds(string manifestText)
{
    var ids = new List<string>();
    var seen = new HashSet<string>();
    foreach (var raw in manifestText.Split('\n'))
    {
        var line = raw.Trim();
        if (!line.StartsWith("pathology:", StringComparison.Ordinal)) continue;
        var body = line.Substring("pathology:".Length);
        var semi = body.IndexOf(';');
        var id = (semi >= 0 ? body.Substring(0, semi) : body).Trim();
        if (id.Length > 0 && seen.Add(id)) ids.Add(id);
    }
    return ids;
}

static void WriteZipEntry(ZipArchive zip, string name, byte[] data)
{
    var entry = zip.CreateEntry(name, CompressionLevel.Optimal);
    using var s = entry.Open();
    s.Write(data, 0, data.Length);
}

// Rewrites a content ZIP so each plaintext <id>.dat becomes the compact CSD1 delta-binary. Packs
// with no .dat entries (e.g. course packs) are returned untouched so their bytes never change. A
// .dat that fails to convert (e.g. an out-of-range sample) is kept as text — the runtime reader
// auto-detects each entry's format, so a mixed pack still loads.
static byte[] ConvertPathologyDatEntries(byte[] zipBytes)
{
    var entries = new List<(string Name, byte[] Data)>();
    var hasDat = false;
    using (var src = new ZipArchive(new MemoryStream(zipBytes, writable: false), ZipArchiveMode.Read))
    {
        foreach (var e in src.Entries)
        {
            using var s = e.Open();
            using var ms = new MemoryStream((int)Math.Max(0, e.Length));
            s.CopyTo(ms);
            entries.Add((e.FullName, ms.ToArray()));
            if (e.Name.EndsWith(".dat", StringComparison.OrdinalIgnoreCase)) hasDat = true;
        }
    }

    if (!hasDat) return zipBytes;

    // Lead order is cosmetic for round-tripping (the parser keys leads by name), but honor the
    // manifest's order when available so binary blocks match the source file's layout.
    IReadOnlyList<Lead> leadOrder = Leads.All;
    var manifest = entries.FirstOrDefault(x =>
        Path.GetFileName(x.Name).Equals("manifest.txt", StringComparison.OrdinalIgnoreCase));
    if (manifest.Data is not null)
    {
        try
        {
            var parsed = PathologyParser.ParseManifest(Encoding.UTF8.GetString(manifest.Data));
            if (parsed.LeadOrder.Count > 0) leadOrder = parsed.LeadOrder;
        }
        catch { /* keep canonical order */ }
    }

    int converted = 0, kept = 0;
    long rawBefore = 0, rawAfter = 0;
    using var outMs = new MemoryStream();
    using (var dst = new ZipArchive(outMs, ZipArchiveMode.Create, leaveOpen: true))
    {
        foreach (var (name, data) in entries)
        {
            var payload = data;
            if (name.EndsWith(".dat", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    var file = PathologyParser.ParsePathology(data);
                    payload = PathologyParser.SerializePathologyBytes(file, leadOrder);
                    converted++;
                    rawBefore += data.Length;
                    rawAfter += payload.Length;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"  WARN: keeping '{name}' as text ({ex.Message})");
                    kept++;
                }
            }

            var entry = dst.CreateEntry(name, CompressionLevel.SmallestSize);
            using var es = entry.Open();
            es.Write(payload, 0, payload.Length);
        }
    }

    Console.WriteLine(
        $"Delta-binary: converted {converted} .dat ({kept} kept as text); " +
        $"uncompressed .dat {rawBefore:N0} -> {rawAfter:N0} bytes.");
    return outMs.ToArray();
}

// Prints one decrypted entry (e.g. manifest.txt) to stdout — handy for inspecting a pack's metadata.
static int Cat(string pack, string entry)
{
    if (!File.Exists(pack)) { Console.Error.WriteLine($"Pack not found: {pack}"); return 1; }
    using var src = EncryptedArchive.Open(pack);
    if (src.ReadPath(entry) is not { } bytes) { Console.Error.WriteLine($"Entry not found: {entry}"); return 1; }
    Console.Out.Write(Encoding.UTF8.GetString(bytes));
    return 0;
}

static int Verify(string pack)
{
    if (!File.Exists(pack))
    {
        Console.Error.WriteLine($"Pack not found: {pack}");
        return 1;
    }

    using var archive = EncryptedArchive.Open(pack);
    var entries = archive.EntryPaths.OrderBy(e => e).ToList();
    Console.WriteLine($"{pack}: {entries.Count} entries");
    foreach (var e in entries)
    {
        Console.WriteLine($"  {e}");
    }
    return 0;
}

// Exercises the exact runtime read path (EncryptedArchive -> EncryptedPathologySource -> parser)
// so a pack can be validated end-to-end without launching the app.
static int InspectPathologies(string pack)
{
    if (!File.Exists(pack))
    {
        Console.Error.WriteLine($"Pack not found: {pack}");
        return 1;
    }

    using var source = EncryptedPathologySource.Open(pack);
    var manifest = source.ReadManifest();
    if (manifest is null)
    {
        Console.Error.WriteLine("FAILED: pack has no readable manifest.txt");
        return 1;
    }

    var ids = source.ListPathologies();
    Console.WriteLine($"manifest entries: {manifest.Entries.Count}");
    Console.WriteLine($".dat files:       {ids.Count}");
    Console.WriteLine($"groups.txt:       {(source.ReadGroupsText() is { Length: > 0 } ? "present" : "absent")}");

    var sampleId = ids.FirstOrDefault();
    if (sampleId is not null)
    {
        var file = source.ReadPathology(sampleId);
        Console.WriteLine(file is null
            ? $"FAILED: could not parse sample pathology '{sampleId}'"
            : $"sample '{sampleId}': {file.Leads.Count} leads parsed OK");
        if (file is null) return 1;
    }
    return 0;
}

// Exercises the runtime course read path (EncryptedArchive -> EncryptedCourseSource -> parser)
// including a coursehost asset fetch, without launching the app.
static int InspectCourses(string pack)
{
    if (!File.Exists(pack))
    {
        Console.Error.WriteLine($"Pack not found: {pack}");
        return 1;
    }

    using var source = EncryptedCourseSource.Open(pack);
    var manifest = source.ReadManifest();
    if (manifest is null)
    {
        Console.Error.WriteLine("FAILED: pack has no readable manifest.txt");
        return 1;
    }

    var courses = source.ListCourses();
    Console.WriteLine($"manifest entries: {manifest.Entries.Count}");
    Console.WriteLine($"courses:          {courses.Count} [{string.Join(", ", courses)}]");

    var courseId = courses.FirstOrDefault();
    if (courseId is not null)
    {
        var course = source.ReadCourse(courseId);
        var lectures = source.ListLectures(courseId);
        Console.WriteLine($"course '{courseId}': parsed={(course is not null)}, lectures={lectures.Count}");

        var lectureId = lectures.FirstOrDefault();
        if (lectureId is not null)
        {
            var lecture = source.ReadLecture(courseId, lectureId, "en");
            Console.WriteLine($"lecture '{lectureId}.en': {(lecture is null ? "MISSING" : $"{lecture.RawHtml.Length} chars")}");
            if (lecture is null) return 1;
        }

        // Prove a coursehost asset resolves (the WebView serves these from memory).
        var asset = source.ReadAsset(courseId, "assets/heart.svg");
        Console.WriteLine($"asset assets/heart.svg: {(asset is null ? "absent" : $"{asset.Length} bytes")}");
    }
    return 0;
}

static void PrintUsage()
{
    Console.Error.WriteLine("ContentPacker — encrypt a content ZIP into a distributable *.pak");
    Console.Error.WriteLine();
    Console.Error.WriteLine("  pack     <input.zip> <output.pak>              Encrypt input.zip into output.pak");
    Console.Error.WriteLine("  binarize <srcDir> <dstDir>                     Compile a loose text .dat dataset to CSD1 binary");
    Console.Error.WriteLine("  pack-dir <srcDir> <output.pak> [--manifest F]  Encrypt a loose (binary) dataset dir into a pak");
    Console.Error.WriteLine("  repack <input.pak> <output.pak>                Migrate a pack to the current container (CSP1 -> CSP2)");
    Console.Error.WriteLine("  prune  <in.pak> <out.pak> <ids|@file>          Delete named pathologies (rhythms); ids CSV or @file (one/line)");
    Console.Error.WriteLine("  add    <target.pak> <source.pak> <out.pak> <ids|@file>  Graft pathologies from source into target (copied byte-for-byte)");
    Console.Error.WriteLine("  apply-acronyms <in.pak> <map.tsv> <out.pak>    Tag manifest + .dat headers with taxonomy acronyms");
    Console.Error.WriteLine("  stamp-revisions <in.pak> [out.pak] [options]   Stamp a per-rhythm `revision:` content id (manifest + .dat)");
    Console.Error.WriteLine("       --length N   hex chars of the content hash (default 6)");
    Console.Error.WriteLine("       --value V    one fixed revision for every rhythm instead of a hash");
    Console.Error.WriteLine("       --map F      id<TAB>revision pairs; ids not listed keep what they carry");
    Console.Error.WriteLine("       --report F   per-rhythm TSV report (default <out>.revisions.tsv)");
    Console.Error.WriteLine("       --dry-run    compute + report only, write no pack");
    Console.Error.WriteLine("  verify   <input.pak>                           Decrypt and list the pack's entries");
    Console.Error.WriteLine("  inspect-pathologies <input.pak>                Parse a pathology pack via the runtime read path");
    Console.Error.WriteLine("  inspect-courses     <input.pak>                Parse a course pack via the runtime read path");
    Console.Error.WriteLine("  list-course-pathologies <course.pak> [out.txt] Find and list all pathologies referenced in a course pack");
    Console.Error.WriteLine("  subset   <in.pak> <out.pak> <ids|@file>         Create a new pack keeping only named pathologies");
}
