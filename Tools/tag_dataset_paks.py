import subprocess
import pathlib
import sys
import shutil

DATA_DIR = pathlib.Path(r"E:\VLN_Project\CardioSimulator\Data")
REPO_ROOT = pathlib.Path(r"E:\VLN_Project\CardioSimulator")
BUILD_ACRONYMS_SCRIPT = REPO_ROOT / "Tools" / "taxonomy-build" / "build_rhythm_acronyms.py"

TARGETS = [
    ("Pathologies-500.pak", None),
    ("Pathologies-5000.pak", "Pathologies-5k.pak"),
    ("Pathologies-10000.pak", "Pathologies-10k.pak"),
    ("Pathologies-30000.pak", "Pathologies-30k.pak"),
]

def main():
    for pak_name, alias_name in TARGETS:
        pak_path = DATA_DIR / pak_name
        if not pak_path.exists():
            print(f"Skipping {pak_name} (not found)")
            continue

        print(f"\n==================================================")
        print(f"  Processing dataset: {pak_name}")
        print(f"==================================================")

        manifest_path = DATA_DIR / f"manifest_{pak_name}.txt"
        map_path = DATA_DIR / f"acronym_map_{pak_name}.tsv"
        tagged_pak_path = DATA_DIR / f"{pak_path.stem}.tagged.pak"
        backup_pak_path = DATA_DIR / f"{pak_name}.untagged.bak"

        # 1. Dump manifest
        print(f"Step 1: Extracting manifest.txt from {pak_name}...")
        cmd_cat = [
            "dotnet", "run", "--project", str(REPO_ROOT / "Tools" / "ContentPacker"), "--",
            "cat", str(pak_path), "manifest.txt"
        ]
        res = subprocess.run(cmd_cat, capture_output=True, text=True, encoding="utf-8", errors="replace")
        if res.returncode != 0:
            print(f"Error dumping manifest for {pak_name}: {res.stderr}")
            sys.exit(1)
        manifest_path.write_text(res.stdout, encoding="utf-8")

        # 2. Build acronym map
        print(f"Step 2: Generating acronym mapping with build_rhythm_acronyms.py...")
        cmd_map = [sys.executable, str(BUILD_ACRONYMS_SCRIPT), str(manifest_path)]
        res_map = subprocess.run(cmd_map, capture_output=True, text=True, encoding="utf-8", errors="replace")
        if res_map.returncode != 0:
            print(f"Error generating map for {pak_name}: {res_map.stderr}")
            sys.exit(1)
        map_path.write_text(res_map.stdout, encoding="utf-8")
        print(res_map.stderr.strip())

        # 3. Apply acronyms
        print(f"Step 3: Applying acronym tags with ContentPacker apply-acronyms...")
        cmd_apply = [
            "dotnet", "run", "--project", str(REPO_ROOT / "Tools" / "ContentPacker"), "--",
            "apply-acronyms", str(pak_path), str(map_path), str(tagged_pak_path)
        ]
        res_apply = subprocess.run(cmd_apply, capture_output=True, text=True)
        if res_apply.returncode != 0:
            print(f"Error applying acronyms to {pak_name}: {res_apply.stderr}")
            sys.exit(1)

        # 4. Backup & replace main pak
        print(f"Step 4: Backing up original to {backup_pak_path.name} and updating {pak_name}...")
        if backup_pak_path.exists():
            backup_pak_path.unlink()
        pak_path.rename(backup_pak_path)
        tagged_pak_path.rename(pak_path)

        # 5. Update alias file if present
        if alias_name:
            alias_path = DATA_DIR / alias_name
            if alias_path.exists():
                print(f"Updating alias file {alias_name}...")
                shutil.copy2(pak_path, alias_path)

        # Cleanup temp manifest & map files
        if manifest_path.exists(): manifest_path.unlink()
        if map_path.exists(): map_path.unlink()

        print(f"Successfully processed and tagged {pak_name}!")

if __name__ == "__main__":
    main()
