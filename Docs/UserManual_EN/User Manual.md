---
title: ECG Master 12x
subtitle: User Manual
version: 1.0.1.949
edition: Instructor Version
build: 2026-12-16
date: December 2026
---

<a id="about"></a>
# About the app and this manual

**ECG Master 12x** is an ECG training simulator for Windows computers. It shows ECG traces the way they look on a monitor or on paper. Use it to learn to recognize rhythms, read lectures, try treatments, and take tests and exams. Teachers can prepare their own tests, courses and ECGs in the app.

> [!IMPORTANT]
> The simulator is for training only. Do not use it to diagnose a real patient or choose their treatment.

## Where to start

| What you need | Where to look |
|---|---|
| Open the app for the first time and see an ECG | [Quick start](#quick) |
| Find your way around the screen | [Main screen and modes](#screen) |
| Find a rhythm, measure an interval, compare two ECGs | [Working with an ECG](#ecg) |
| Read a lecture and test yourself | [Courses and lectures](#courses), [Testing](#testing) |
| Give an exam to one student or to a group | [Students](#students), [Exam](#exam), [OSCE](#oske) |
| Prepare your own test, lecture or ECG | [Teaching materials](#author) |
| Connect a manikin or a monitor | [Connecting equipment](#device) |
| Solve a problem | [If something goes wrong](#trouble) |

## How to read the instructions

- Names of buttons, tabs and fields look like this: **“Start”**. They are spelled the same way as in the app.
- A red number in the text, such as (1), points to the frame with the same number in the nearest picture.
- In some wide forms the middle is cut out so that the text stays readable. A white dashed line marks the cut.
- Unfamiliar words are explained in the [glossary](#terms).

This manual describes the full version of the app: the window title says “Instructor Version”. Your version number is at the bottom of the **“Settings”** window, under “About”. If it differs from the one on the cover, some buttons may look different.

<!-- pagebreak -->

<a id="language"></a>
## What is in Russian in this version

The buttons and menus are in English, but part of the supplied teaching material is so far available only in Russian:

- the course «Электрокардиография - Общий курс» (Electrocardiography: General Course) with its lectures;
- the question bank and the demo test;
- the OSCE form;
- the name of the treatment protocol;
- the page that students open on their phones during a [group exam](#group).

You can add your own material in English: [tests](#author), [courses](#course-ctor) and [OSCE forms](#oske-ctor). The pictures in this manual show translated samples, so on your screen the same places may contain Russian text.

<a id="quick"></a>
# Quick start

In a few minutes you will open the app, choose a rhythm, start the trace and measure the interval between heartbeats. You need no extra equipment.

## Step 1. Start the app

1. Double-click the **ECG Master 12x** shortcut on the desktop. If there is no shortcut, open the Windows Start menu and begin typing the name.
2. Wait for the greeting “Welcome to the world of ECG”.
3. Click **“Start”** (2). If you don't want to see the greeting again, tick **“Don't show this again”** (1) first.

   ![The greeting](images/start-welcome.png){w=60}

4. Maximize the window: click the square button in its upper right corner. In a small window some button labels are cut off.

**What you should see:** the main screen with an ECG trace.

> [!NOTE]
> **The app opened in another language?** Click the green button under the greeting, then the gear at the lower right. In the third group from the top (Language), choose **“English”**: the text changes at once. Close the window with the button at the bottom.
>
> **The app is not installed yet?** See [installation](#install). **It asks for a license?** See [activation](#license).

## Step 2. Choose a rhythm

1. Click the **“Rhythms”** tab (1) at the left edge of the screen. A list opens.
2. Click the search field (2) and type `sinus`.
3. Choose **“35 Sinus Arrythmia”** (4). This is how the app spells the name.

   ![The list of rhythms. Click a group (3) to fold or unfold it](images/rhythms.png){w=76}

**What you should see:** the name “Sinus Arrythmia” at the top of the screen and “HR 35 bpm” on the right. To close the list, click the **“Rhythms”** tab again.

## Step 3. Start the trace

1. Click **▷** at the lower right. The trace starts moving, and the button shows a square **☐** (1).
2. To stop the trace, click **☐**.

   ![The trace is running: the button (1) shows a square](images/run.png){w=64}

> [!TIP]
> The speaker button at the upper right turns the heartbeat sound on and off.

## Step 4. Measure the interval between heartbeats

1. Stop the trace with **☐**.
2. Click the ruler button at the bottom of the screen.
3. Find two tall peaks next to each other: these are R waves. Press the left mouse button at the first one (1) and, without releasing it, drag the line to the second one (2).
4. Read the result in the box (3).

   ![The ruler: 1643 ms between the peaks, which is 37 beats per minute](images/ruler.png){w=86}

5. Click the ruler button again to turn it off.

| On the screen | What it means |
|---|---|
| **Δt 1643 ms** | 1643 milliseconds, or about 1.6 seconds, passed between the points |
| **37 bpm** | With this interval the heart beats 37 times a minute |
| **Δ 0.10 mV** | One point is 0.10 millivolts higher than the other |

Your numbers will be slightly different: they depend on which waves you choose. In sinus arrhythmia the gaps between beats vary, so the rate changes from beat to beat too.

**Done.** You can now open a rhythm, start the trace and measure it.

## What to try next

- Learn more about the rhythm: click the graduation cap button at the upper right ([details](#info)).
- See how a shock restores the rhythm: [treatment](#treatment).
- Read your first lecture: [courses and lectures](#courses).
- Take a short test: [testing](#testing).

<a id="screen"></a>
# Main screen and modes

## What is on the screen

![The main screen in “Teaching” mode](images/main-screen.png)

| No. | What it is | What it is for |
|---|---|---|
| (1) | List of modes | Opens tests, the exam, students and the constructors |
| (2) | List of courses | **“All rhythms”** is the monitor with every ECG; a course name opens its lectures |
| (3) | Rhythm name | Shows which ECG is open |
| (4) | “Rhythms” tab | Opens the list of ECGs |
| (5) | Trace of one lead | The label on the left (II, V2) is the name of the lead. The rectangle before the trace shows the height of 1 millivolt |
| (6) | Sound, rhythm information, heart rate | Turn on the beat sound, read about the rhythm, see the rate |
| (7) | Bottom bar | Appearance of the trace and tools |
| (8) | Grid scale | The speed and gain that the grid corresponds to |
| (9) | Gear | Opens **“Settings”** |

<a id="bar"></a>
## Bottom bar

![The bottom bar: the left half above, the right half below](images/bar.png)

| No. | Button | What it does |
|---|---|---|
| (1) | **“12×”** | How many leads to show |
| (2) | **“2 Cols”** | How to arrange the leads: 1 column, 2 columns or a grid |
| (3) | **“25 mm/s”** | Speed: the higher it is, the wider the trace |
| (4) | **“10 mm/mV”** | Gain: the higher it is, the taller the waves |
| (5) | **“100%”** | Zoom |
| (6) | **“Artifacts”** | Adds interference |
| (7) | **“Filter: None”** | Removes interference from the screen |
| (8) | **“Electrodes”** | Shows where electrodes are placed and what happens when they are placed wrongly |
| (9) | **“3D”** | Opens the 3D heart |
| (10) | **“pQRSt”** | Measures waves and intervals |
| (11) | **“EOS”** | Finds the electrical axis of the heart |
| (12) | **“Treatment”** | Opens the defibrillator, drugs and other interventions |
| (13) | **“Tips”** | Shows explanations for this ECG |
| (14) | Ruler | Measures time and height on the trace |
| (15) | **“Compare”** | Shows several rhythms together |
| (16) | **▷** / **☐** | Starts and stops the trace |
| (17) | Arrows | Switch to full screen and back |
| (18) | Gear | Opens **“Settings”** |

<a id="modes"></a>
## How to switch modes

1. Click the name of the current mode (1) in the upper left corner. After the app starts it is **“Teaching”**.
2. Choose the mode you need from the list (2).

   ![The list of modes](images/modes.png){w=64}

| Mode | What it is for |
|---|---|
| **“Teaching”** | View ECGs, read lectures, try treatments |
| **“Testing”** | Practice: you see an explanation after every answer |
| **“Examination”** | Take a graded test, alone or as a group |
| **“OSKE”** | Describe an ECG on a form, as at an exam station (OSCE) |
| **“Constructor ECG”** | Create or change an ECG |
| **“Course Constructor”** | Prepare lectures |
| **“OSCE Constructor”** | Set the correct answers for the station |
| **“Test Constructor”** | Build a test, add to the question bank |
| **“Learning Quality”** | See what a student has learned and what to repeat |
| **“Students”** | Keep the list of students |
| **“Treatment Protocols”** | See how rhythms respond to treatment |

> [!NOTE]
> If a mode is missing from the list, the administrator may have hidden it. See [administrator mode](#admin).

<a id="ecg"></a>
# Working with an ECG

Everything in this chapter is done in **“Teaching”** mode with **“All rhythms”** selected in the list next to it.

## Find and open a rhythm

1. Click the **“Rhythms”** tab (1) on the left.
2. Type a number or part of a name in the search field (2), for example `flutter`.
3. If the group (3) is folded, click it. Choose a rhythm (4). The open rhythm is shown in red.

   ![The list of rhythms and its buttons](images/rhythms.png){w=76}

The buttons above the list (5), from left to right: teaching ECGs, clinical cases, order by group or by alphabet, unfold all groups, fold all groups. The pin button (6) keeps the list open.

<a id="view"></a>
## Adjust how the trace looks

1. Click a button on the left side of the bottom bar, for example **“12×”** (1).
2. Choose a value from the list that opens (2).

   ![Choosing the number of leads](images/leads.png){w=60}

| I want to | What to click |
|---|---|
| Look at one lead up close | **“12×”** → **“1×”** |
| See all 12 leads at once | The first button → **“12×”**, the second → **“2 Columns”** |
| Stretch the trace sideways | **“25 mm/s”** → a higher value |
| Make the waves taller | **“10 mm/mV”** → a higher value |
| Enlarge the whole picture | **“100%”** → a higher value |

25 mm/s and 10 mm/mV are the usual values for a paper ECG. They are a good place to return to.

<a id="info"></a>
## Learn about the rhythm

Click the graduation cap button (1). A card (2) opens with the rhythm's name, its abbreviation and the number of leads. To close it, click **✕**.

![Information about the open rhythm](images/rhythm-info.png){w=50}

## Measure waves and intervals

For a single distance, the [ruler](#quick) is quicker. **“pQRSt”** shows all the main values at once.

1. Click **“pQRSt”** at the bottom. The “Measurements” window opens on the right.
2. Look at the durations (3): heart rate, R-R and QT intervals, QRS width and others.
3. Below, look at the height of the waves (4) in each lead.
4. To see the edges of the waves on the trace, tick **“Lines”**; to label them, tick **“Values”** (1).
5. If you need only one part of the ECG, choose it under **“Detect window”** (2).

   ![The “Measurements” window](images/pqrst.png){w=46}

> [!NOTE]
> If you see “This ECG has no signal markup yet.”, this ECG has no measurements so far. A teacher adds them in the [ECG constructor](#ecg-ctor). Use the ruler for now.

## Find the electrical axis of the heart

The electrical axis (EOS in the app) shows the overall direction of the electrical signal of the ventricles.

1. Click **“EOS”** at the bottom.
2. Find the result in the line with the letter α (2): in the picture it is 65°, a normal axis. The blue line in the circle (1) shows the same direction.
3. To read how to find the axis by hand, click **ⓘ** (3).
4. Close the window with **✕** (4). The arrow next to it moves the window if it covers the trace you need.

   ![The EOS window](images/axis.png){w=50}

## See the tips

Click **“Tips”**. If a teacher has added explanations to this ECG, a “We see:” window opens with a list of signs, and the relevant places are highlighted on the trace. If there are none, the app says “No tips are marked on this ECG.” You can add them in the [ECG constructor](#ecg-ctor).

![Tips: the list of signs above, a highlighted place on the trace below, here a T wave](images/tips.png){w=74}

<a id="compare"></a>
## Compare rhythms

1. Open the first rhythm as usual and click **“Compare”** at the bottom.
2. Click a gray strip that says **“Tap to add comparison”**.
3. In the “Select comparison” window, choose a rhythm (1) and **always a lead** (2) as well. Without a lead you cannot click **“OK”**.
4. Click **“OK”** (3).

   ![Choosing the second rhythm](images/compare-choose.png){w=56}

5. Look at both traces. To add one more, click a gray strip again (1).

   ![Two traces together: sinus arrhythmia and atrial fibrillation](images/compare.png){w=74}

6. To finish, click **“Compare”** again and then **“Exit comparison”** in the window that opens.

> [!TIP]
> After a comparison the leads may stay arranged as a grid. To bring back the earlier view, click **“Grid”** at the bottom and choose **“2 Columns”**.

<a id="noise"></a>
## Practice with interference

A real ECG may contain interference from the patient's movements, muscle tremor or the power supply. In the simulator you can add it and remove it.

1. Click **“Artifacts”** and choose an interference, for example **“Mains interference”**. You can choose several.
2. Click **“Filter: None”**. The top of the menu shows the signal quality, for example “Barely acceptable”.
3. Choose **“Lowpass (40Hz)”**. The trace becomes cleaner.

   ![The same lead: mains interference and the same ECG with the filter](images/noise.png){w=80}

4. To bring back the clean trace, choose **“No artifacts”**, and **“None”** in the filters.

| Filter | What it removes |
|---|---|
| **“Lowpass (40Hz)”** | Fine trembling: muscles, power supply |
| **“Highpass (0.5Hz)”** | The slow drift of the line up and down |
| **“Bandpass (0.5-40Hz)”** | Both |

Interference and filters change only the picture. The ECG itself stays the same.

<a id="electrodes"></a>
## Check electrode placement

1. Click **“Electrodes”**. A labeled diagram opens.
2. Click **“Swapped”** (2) to see an ECG with swapped electrodes, or **“Displacement”** (3) to see one with displaced electrodes.
3. Click **“Close”** (4) and see how the trace has changed. The **“Electrodes”** button at the bottom turns red to remind you of the fault.
4. To bring back the correct ECG, open the window again and click **“All OK”** (1).

   ![The “Electrodes” window](images/electrodes.png){w=82}

<a id="heart"></a>
## Look at the heart in 3D

The heart is on the left of the window and its ECG on the right. Both show the same instant.

1. Click **“3D”** at the bottom and wait for the model to load.
2. Turn the heart by dragging it with the mouse. Zoom with the mouse wheel. You can drag the line between the heart and the ECG.
3. Choose a view at the top (1): **“Anatomy”**, **“Conduction”**, **“Leads”**, **“ACS”** (acute coronary syndrome) or **“Murmur”**. Its settings appear in the middle of the bottom bar (2).
4. In the anatomy view, choose a section, then a part of the heart in the **“Structures”** list: it is marked on the model. The **“Description”** button (9) opens and closes a text about it.
5. **“X-ray view”** (7) makes the walls transparent. The **“Cuts”** list (8) cuts the heart open and sets the direction of the cut.
6. Close the window with **✕** (10).

   ![The “Anatomy” view: the heart on the left, the ECG (4) on the right](images/heart-anatomy.png)

### See the heart beat

The numbers in these steps refer to the picture above.

1. Click **▷** at the bottom left (3). A bright point runs through the heart: this is the impulse. A second point writes the ECG (4) at the same instant. The atria contract with the P wave, the ventricles with the QRS complex. In the **“Conduction”** view the heart stays still: there you turn the contraction on yourself, with **“Contraction”** at the bottom right.
2. To stop, click the same button again. The heart freezes so that you can study it. The next click continues from the same place.
3. To go through the beat by hand, drag the ECG left or right with the mouse: the heart follows.
4. Choose the speed next to **▷**. It starts at “0.5×”: everything runs at half the real speed. The “Rate” slider sets the heart rate, from 40 to 180 beats per minute.
5. **“No contraction”** (6) stops the heart while the ECG keeps running. The **“Contraction”** button in the same place brings the movement back.
6. To see the valves work, cut the heart open in the **“Cuts”** list (8): the mitral and tricuspid valves are open while the ventricles fill, the aortic and pulmonary valves while they contract.

### Choose the leads of the ECG

The buttons above the ECG (5) show **“1 lead”** in large size, all **“12 leads”** at once, or the **“Extra leads”**: V7–V9 on the back and V3R–V6R on the right of the chest. Below the ECG you choose the paper speed (25 or 50 mm/s) and the height of the waves (5, 10 or 20 mm/mV).

> [!IMPORTANT]
> The model draws this ECG itself; it is not a patient's recording. **“Draft ECG”** means that a doctor has not yet signed its numbers.

### See the parts of the conduction system

Choose the **“Conduction”** view. The heart opens in section. Numbered pins mark the SA node, the AV node, the bundle of His, its left and right branches and the Purkinje fibers. Click a pin to open its description. The SA node (pin 1), where every impulse starts, lies at the mouth of the superior vena cava.

![The “Conduction” view. Pin 1 is the SA node](images/heart-conduction.png)

### See where the electrodes are

1. Choose the **“Leads”** view.
2. Click **“Additional leads”**: V3R–V6R and V7–V9 join the twelve on the model. Click it again to take them away.
3. **“Nehb leads”** shows D, A and I in place of the twelve leads. Their labels on the model are in Russian.

### See how an infarction develops

1. Open the **“ACS”** view.
2. Choose the blocked artery (1). Next to it you can set the coronary supply type and the flow in the artery (2). The line above the ECG says which part of the heart suffers, what stage it is and in which leads you can see it (6). These leads are marked in color.
3. Click **▷**, then **“Develop infarct”** (3): a dark zone starts to grow and contracts less and less. **The ECG changes with it**: first a tall T wave, then ST elevation, a Q wave and an inverted T. The button changes to **“Pause”** and stops the playback.
4. Use the slider (4) to go to any stage by hand, from the first minutes to a scar.
5. If the posterior wall or the right ventricle suffers, click **“Extra leads”** above the ECG: the usual twelve hardly show it.
6. Tick **“Show supply zones”** (5) to color the areas fed by different arteries.

   ![An infarction after the left anterior descending artery is blocked](images/heart-acs.png)

### Play the heart: the “Murmur” view

In this view you start an impulse yourself and see what it looks like on the ECG.

1. Open the **“Murmur”** view.
2. Click the heart: the SA node, the AV node or a bundle branch (the pins SA, AV, LBB, RBB), an atrium or the wall of a ventricle. An impulse is born there, a yellow wave runs from it, and the ECG writes that beat. The line above the ECG names it, for example “Ventricular premature beat from the left ventricle”.
3. Click **“Continuous”** (1) to make that place fire again and again. **“Single”** brings the normal rhythm back.
4. Click a coronary artery: its zone darkens for a short time, and ST rises in its leads and comes back. This is a short ischemia.
5. If the place is hard to hit, open the **“Places”** list (2): it has the same places and arteries.
6. Choose a ready-made rhythm in the **“Case”** list (3). There are 27, from normal rhythm, blocks and tachycardias to fibrillation, hypertrophy and WPW. In hypertrophy the heart opens and you can see that the wall is thicker.
7. **“Wave”** (4) shows and hides the wave, and **“Sound”** (5) turns the heart sounds on. In the list next to it (6), choose a murmur, for example “Aortic stenosis”, to hear where between the sounds it lies.

   ![The “Murmur” view: a premature beat from the left ventricle](images/heart-murmur.png)

> [!NOTE]
> In ventricular fibrillation a click on the heart starts nothing: the ventricles do not answer single impulses. The line above the ECG says why.

<a id="treatment"></a>
## Treatment: restore the rhythm with a shock

This example shows how treatment changes the trace.

1. Open the rhythm **“45097 Ventricular fibrillation”** and click **▷**.
2. Click **“Treatment”** at the bottom. A panel opens on the right. The red line (1) warns that the circulation has stopped.
3. Read what should be done for this rhythm (2).
4. Turn on “CPR — chest compressions” (5).
5. Check that the energy is 200 J and click **“SHOCK”** (3).

   ![The “Treatment” panel. Also shown: drugs (4), speed of time (6), log (7)](images/treatment.png){w=60}

**What you should see:** most often the rhythm becomes sinus, and the log shows the line “Rhythm changed to: Sinus rhythm”.

![The log after a successful shock](images/treatment-done.png){w=60}

> [!NOTE]
> As in real life, a shock does not always help: in about two or three cases out of ten it leads to asystole, a flat line. This is not an error. To start again, choose the original rhythm in the **“Rhythms”** list once more. The **“Cancel”** button at the top of the panel does not bring the rhythm back: it clears the settings and the log.

### Give a drug

Take atrial fibrillation as an example: amiodarone helps with it.

1. Open the rhythm **“673 Atrial Fibrillation”** and click **“Treatment”**. “Protocol for this rhythm” (1) lists what you can do and what to expect.
2. Click **“Amiodarone”** (2). The dose of 300 mg is filled in for you; you can change it.
3. Click **“Give”** (3). A countdown starts at the top (4), and an entry appears in the log (5).
4. Wait for the countdown to end. If you don't want to wait, click **“Apply”** (6).

   ![Amiodarone has been given; the rhythm will change in 42 seconds](images/treatment-drug.png){w=58}

**What you should see:** the rhythm becomes sinus, and the log says so.

Drugs do not act at once, so time is sped up: at ×60 a minute passes in a second. If the countdown does not start, this drug did not change the rhythm.

Sometimes the app warns you, for example: “Adrenaline needs CPR to be effective”. Click **“Cancel”** to go back and correct the action, or **“OK”** to continue anyway.

The **“Save”** button next to the log writes it to a text file, for example to discuss with students.

<a id="clinical"></a>
## Clinical cases

Besides the ECG, a clinical case has a short patient history.

1. Open the **“Rhythms”** tab and click the stethoscope button (1).
2. Choose a case (2).
3. Read the card (3) under the list: complaints, age, heart rate.

   ![A clinical case and the patient card](images/clinical.png){w=43}

To return to the ordinary list, click the graduation cap button to the left of the stethoscope. If a card has not been filled in, it does not appear under the list.

<a id="courses"></a>
# Courses and lectures

## Open a lecture

1. In **“Teaching”** mode, click **“All rhythms”** (1) next to the name of the mode.
2. Choose a course (2). The supplied course is called «Электрокардиография - Общий курс»; the picture shows its translated name.

   ![Choosing a course](images/course-choose.png){w=76}

3. Choose a section in the list next to it. If one more list appears on the right, choose a subtopic there.
4. Scroll through the lecture with the mouse wheel.

   ![A lecture: course (1), section (2), test (3), exam (4), switch to the monitor (5)](images/lecture.png)

To open the monitor with all the ECGs again, choose **“All rhythms”** in the list of courses.

> [!NOTE]
> The supplied lectures are in Russian. The picture shows a translated sample. You can write your own lectures in English: [create a course](#course-ctor).

## Open an ECG from a lecture on the monitor

1. Under the trace in the lecture, click **“Open on monitor”** (1).
2. Study the ECG: the ruler, the electrical axis and the other tools work here.
3. To return to the lecture, click **✕** at the upper right.

   ![An ECG inside a lecture](images/lecture-ecg.png){w=78}

You can also open the monitor without an example: click the heart button at the upper right.

> [!NOTE]
> If you see “ECG unavailable” instead of a trace, this ECG is not in your set. Open a similar rhythm through **“All rhythms”**.

<a id="quicktest"></a>
## Test yourself after a lecture

1. Click **“Take the test”** above the lecture. The “Quick test” window opens.
2. Choose **“Ready test”** (1) to take a test from the list, or **“Generate”** (2) to have the app make a new one.
3. Choose a test (3).
4. Click **“Start test”** (4). The test starts at once.

   ![A quick test after a lecture. The button (5) takes you back to the text](images/quick-test.png){w=66}

The **“Take the exam”** button next to it opens the exam. The [“Exam”](#exam) chapter explains how it differs from a test.

<a id="students"></a>
# Students

The list of students lets you save test and exam results with a name and a group.

## Add a student

1. Choose the **“Students”** mode.
2. Enter the full name (1) and the group (2). The e-mail (3) is optional.
3. Click **“Register”** (4).

   ![The registration form](images/student-add.png){w=64}

**What you should see:** the student appears on the right, in their group. A group is created when you enter its name for the first time. Always write it the same way: for the app, “L-401” and “L401” are two different groups.

<!-- pagebreak -->

## Edit, delete, see progress

![The list of students](images/student-list.png){w=82}

| Button | What it does |
|---|---|
| **“Import”** (1) | Loads students and their results from a file |
| **“Export”** (2) | Saves students and results to a file |
| Chart (3) | Opens this student's [“Learning Quality”](#quality) |
| Pencil (4) | Opens the student's details for editing |
| Cross (5) | Deletes the student **at once, without asking** |

## Move the list to another computer

1. On the first computer, click **“Export”** (2) and save the file, for example to a USB drive. A message says how many students and results were saved.
2. On the second computer, open the **“Students”** mode, click **“Import”** (1) and choose this file.
3. Read the message: it says how many students and results were loaded.

> [!WARNING]
> The file contains students' names and grades. Store it as carefully as a grade book.

<a id="testing"></a>
# Testing

Testing is practice. After every answer you see whether it was right, with an explanation.

## Take a test

1. Choose the **“Testing”** mode.
2. Click **“Individual”** (1). The **“Group”** option (2) works the same way as a [group exam](#group).

   ![The choice: one person or a group](images/test-choice.png){w=52}

3. Choose a theme (1). **“All themes”** keeps every test in the list.
4. Choose a student (2). **“No registration”** is fine for a trial: the result will have no name.
5. Leave **“Ready test”** (3) selected and choose a test from the list (5). How to make a new test (4) is described [below](#generate).
6. Click **“Start test”** (6).

   ![The form before a test](images/test-form.png){w=86}

7. Read the question and choose an answer. An explanation appears.
8. Click **“Next question”** and, after the last one, **“Finish”**.

> [!IMPORTANT]
> While a test is running, do not switch to other programs or take screenshots. The app treats this as a violation and ends the attempt at once.

![The violation message: the attempt is over](images/violation.png){w=48}

If you need to stop, click **“Abort test”** and confirm. The answers of this attempt are not saved.

<a id="generate"></a>
## Make a test automatically

1. In the same form, click **“Generate”**.
2. Choose one or more types of questions (1).
3. Set how many questions to ask (2), from 5 to 30, how many minutes to give (3), from 5 to 45, and the difficulty (4).
4. Click **“Start test”**.

   ![Settings of a new test: the left part of the form above, the right part below. The number (5) shows how many questions the bank has](images/test-generate.png){w=86}

If no matching questions are found, choose a wider theme: a whole section instead of one subsection.

<a id="results"></a>
## See the results

1. Open the **“Results”** tab at the top.
2. Choose an attempt on the left.
3. On the right, read the result (1) and the review. A green tick marks the right answer, a red cross marks a wrong one (2).

   ![Review of an attempt](images/test-result.png){w=78}

The **“Delete”** button at the bottom removes the selected entry, **“Clear all”** removes all of them. They cannot be brought back.

<a id="exam"></a>
# Exam

| | Testing | Exam |
|---|---|---|
| Explanations after an answer | Yes | No, the review comes only at the end |
| Is a student needed | Optional | Preferably: the result is saved with a name |
| Grade | Number of right answers | “Passed” if at least 60 % are right |
| Another try | **“Restart”** | **“New attempt”** |

## Examine one student

1. Add the student to the list if they are not there yet: [how to do it](#students).
2. Choose the **“Examination”** mode and click **“Individual”**.
3. Choose the student (1) and the test (2).
4. Seat the student at the computer and click **“Continue →”** (3).

   ![The form before an exam](images/exam-form.png){w=86}

5. The student answers the questions and, after the last one, clicks **“Finish”**. The answers are sent at once.

> [!IMPORTANT]
> The exam starts as soon as you click **“Continue →”**, and the clock is already running. Close messengers and programs that show notifications beforehand: switching to another window ends the exam.

**What you should see:** the result (1) and a review of the answers. The result is saved on the **“Results”** tab. To take the exam again, click **“New attempt”** (2).

![An exam result](images/exam-result.png){w=60}

> [!WARNING]
> Do not put “Assemble ECG” questions, where a trace is put together from parts, into an exam. In this version they cannot be answered during an exam and count as wrong. Use them in the **“Testing”** mode.

<!-- pagebreak -->

<a id="group"></a>
## Examine a group using phones

Students answer on their own phones. Nothing needs to be installed on the phone.

**Prepare:** connect the computer and the phones to **the same Wi-Fi network**. A guest network often does not work because it keeps devices from seeing each other.

1. Choose the **“Examination”** mode → **“Group”**.
2. Choose a theme and a test and click **“Start session”**.
3. Show the QR code (1) to the group, for example on a projector. If the code cannot be read, a student can type the address under it (2) in the phone's browser.
4. Watch the list (3): it shows how many people have joined and how many have finished.
5. When everyone has finished, click **“Stop session”** (4).

   ![The teacher's screen during a session](images/group-qr.png){w=64}

**What the student does:** enters their full name and group, starts the test, answers the questions and sends the answers. Tapping a trace opens it separately, and it can be enlarged with two fingers.

In this version the phone page is in Russian. Show the group this table:

| On the phone | What it means |
|---|---|
| «ФИО» | Full name |
| «Группа» | Group |
| «Начать тест» | Start the test |
| «Завершить и отправить» | Finish and send the answers |
| «Результат», «Зачёт», «Незачёт» | Result, passed, failed |
| «Результат сохранён. Можно закрыть страницу.» | The result is saved, the page can be closed |

![The student's phone: registration, questions with an ECG, result](images/group-phone.png){w=82}

> [!WARNING]
> Do not click **“Stop session”** while the list shows students marked “in progress…”: they will not be able to send their answers.

<a id="oske"></a>
# OSCE

An OSCE is an exam in which a student shows a practical skill. Here the skill is describing an ECG: the student studies the trace and fills in a report form. In the list of modes it is called **“OSKE”**.

1. Choose the **“OSKE”** mode.
2. Choose a specialty (1) and click **“Start OSCE”** (2).

   ![The first screen of the station](images/oske-start.png){w=64}

3. Choose a student (1). The name and group are filled in for you.
4. Check the specialty (2) and choose an ECG (3).
5. Click **“Start OSCE”** (4).

   ![Student details and the choice of an ECG](images/oske-dialog.png){w=44}

6. The student studies the ECG and marks an answer in every block: rhythm, axis, heart rate and others.
7. The student clicks **“Finish”** and confirms.

   ![The station result: right and wrong blocks](images/oske-result.png){w=62}

By default, **all** blocks must be answered correctly to pass. A teacher can lower this threshold in the [OSCE constructor](#oske-ctor). Earlier attempts are kept on the **“Results”** tab.

> [!NOTE]
> “No ECGs yet” means that no correct answers have been prepared for this specialty. They are also set in the [OSCE constructor](#oske-ctor). Do not switch to other programs during an OSCE: the attempt will end.

<a id="quality"></a>
# Learning Quality

This mode collects a student's results and suggests what to repeat. It counts only tests linked to sections of a course: [how to link them](#test-link).

1. Choose the **“Learning Quality”** mode and a student on the left. If you don't see the list, click the narrow handle at the left edge.
2. Find a section with a red mark (1) and click it. Its subtopics open (2).
3. Click **“Take”** or **“Retake”** (3) next to a subtopic to have the student take its test.

   ![The map of sections](images/quality-map.png){w=62}

| Color | Result | What to do |
|---|---|---|
| Green | Above 80 % | The material is learned |
| Orange | From 40 to 80 % | Repeat it and take the test again |
| Red | Below 40 % | Go back to the lecture |

On the right you see the overall progress (1), the next topic (2) and the topics that still need work (3). The slider (4) sets the difficulty of the next test.

![Today's study plan](images/quality-plan.png){w=68}

<a id="author"></a>
# Teaching materials

## Build a test from the question bank

1. Choose the **“Test Constructor”** mode. The **“Generator”** tab opens.
2. Choose the types of questions (1).
3. Choose themes (2) or rhythms (3). You can choose several.
4. Set the number of questions (4) and the time in minutes (5).
5. Click **“Generate”** (6).

   ![The test generator](images/gen.png){w=78}

6. Look through the questions. Click **“Close”** (2) if everything is fine, or **“Open in editor”** (1) to correct something.

   ![The new test is ready](images/gen-done.png){w=44}

The new test appears in the “Ready tests” list on the left and in the **“Testing”** and **“Examination”** modes.

![Ready tests: view (1), edit (2), delete (3). A star marks the key test of a block (4)](images/test-ready.png){w=72}

> [!NOTE]
> All questions in the supplied bank are in Russian, so a generated test will be in Russian too. For a test in English, write your own questions: in the editor or in the question bank.

<a id="test-link"></a>
## Correct a test or create your own

1. In the **“Test Constructor”**, open the **“Editor”** tab.
2. Choose a test on the left or click **“New test”**.
3. Enter a title (1) and choose a block of the course (2). Tick **“Key test of the block”** (3) if this is the test that “Learning Quality” should offer.
4. For each question, choose its type (5), enter the options and mark the right one (7).
5. For the answers to count in “Learning Quality”, set the **“Course section”** (6) of every question.
6. Click **“Save”** (4).

   ![The test editor](images/test-editor.png){w=88}

In the “Seconds per question” field, zero means no time limit.

## Add to the question bank

The bank is the common store from which tests are built. It opens on the **“Question bank”** tab.

![The question bank](images/bank.png){w=90}

- Find a question: type a word in the search field (1) or choose a theme, a rhythm (2) and a type (3).
- Add one: click **“New question”** (5).
- Add many from a file: **“Import JSON”** (4). A file in this format is prepared by whoever maintains the questions.
- Edit a question with the pencil (6), delete it with the bin (7).

> [!WARNING]
> The **“Delete all”** button is right next to the import button. Do not click it if you want to remove just one question.

<a id="course-ctor"></a>
## Create a course with lectures

A course consists of topics, and a topic consists of subtopics. A subtopic is the lecture that a student reads.

1. Choose the **“Course Constructor”** mode and click **“New Course”** (1). Enter a title.
2. Click **“New Topic”** (2).

   ![The course constructor. On the right (5) is the lecture as the student will see it](images/course-ctor.png)

3. Enter the topic title (1), leave the type **“Group”** (2) and click **“Create”** (3). The **“Lecture”** type is for a topic without subtopics.

   ![A new topic](images/course-topic.png){w=40}

4. Click **“New Subtopic”** (3 in the first picture) and enter its title.
5. Build the lecture with the buttons in the “Add” row (4): **“Heading”**, **“Text”**, **“List”**, **“Image”** and others. You fill in each block on the left and see the result on the right at once.
6. Click **“Save”** (6). When everything is saved, this button disappears.

**What you should see:** the course appears in the list of courses in **“Teaching”** mode.

### Put an ECG into a lecture

1. In the “Add” row, click **“ECG”**.
2. Click **“Select rhythm”** (1) and choose an ECG. Its name then appears on the button.
3. Choose the leads (2).
4. If you like, set the layout (3), the size (4) and a caption (5).

   ![A block with an ECG](images/course-ecg.png){w=78}

> [!WARNING]
> The buttons that delete a course, a topic or a subtopic are next to the ones that create them. The app asks before deleting: read what exactly will be deleted. This cannot be undone.

<a id="ecg-ctor"></a>
## Prepare your own ECG

It is best not to change the original ECGs. Make a copy and work with it.

1. Choose the **“Constructor ECG”** mode and open the rhythm you need in the list on the left.
2. Click the copy button (7), enter a new name and confirm.
3. Change the copy: place points, add tips or a patient card.
4. Click the floppy disk button (12) to save. It appears when there is something to save.

   ![The top panel of the ECG constructor](images/ecg-ctor-bar.png){w=82}

| No. | What it does |
|---|---|
| (1), (2), (3) | Create an ECG, rename it, choose its group |
| (4), (5) | Fill in the clinical case card, the rhythm information |
| (6) | Mark whether the ECG has been checked |
| (7), (8) | Make a copy, delete the ECG |
| (9) | Calculate some leads from the others |
| (10), (11) | Insert an element of the trace, manage inserted ones |
| (12) | Save |
| (13), (14) | Choose a lead; insert a P wave, a QRS complex, a T wave and others |

### Mark the waves

The **“pQRSt”** button works for a student only if the ECG has been marked.

1. Choose the pin tool (2) on the right. The “Significant Points” panel opens.
2. Click **“Auto-Detect”** (1). The app finds the waves itself.
3. Check the points on the trace and correct the wrong ones. Save the ECG.

### Add tips

The student sees them with the **“Tips”** button.

1. Choose the speech bubble tool (6) on the right.
2. Choose the kind of mark (3) and a color (4), then draw it on the trace.
3. Click **“Comments / explanations…”** (5) and write what can be seen here. Save the ECG.

   ![Marking the waves on the left, tips on the right](images/ecg-ctor-panels.png){w=66}

### Add a clinical case

Click the button with a person in the top panel, fill in the title, the description and the patient details, and save. From then on, look for this ECG not in the ordinary list but among the [clinical cases](#clinical): it is shown there under the title of the case.

<a id="oske-ctor"></a>
## Prepare an OSCE station

1. Choose the **“OSCE Constructor”** mode and the **“Reference answers”** tab (1).
2. Choose a specialty (3) and an ECG (4).
3. Mark the right answers in all blocks (6).
4. Click **“Save key”** (5). “Saved ✓” appears next to it.

   ![The right answers for one ECG](images/oske-ctor.png){w=88}

**What you should see:** the ECG becomes available in the **“OSKE”** mode for this specialty.

To change the questions of the form or the passing threshold, open the **“Form template”** tab (2). This is also where you can translate the form into English. In the **“Pass threshold, %”** field, set what share of the blocks must be described correctly, then click **“Save form”**.

<!-- pagebreak -->

<a id="protocols"></a>
## See the treatment protocols

The **“Treatment Protocols”** mode shows the rules by which a rhythm changes in the [“Treatment”](#treatment) panel: what to do, which rhythm will follow, after how long and how likely it is. Choose a protocol in the list (1). The supplied one has a Russian name: it follows a Moscow health department standard. Further down the same page you will find the rules, a cardiac arrest algorithm and drug doses.

![The protocol table](images/protocols.png){w=88}

Only the [administrator](#admin) can change protocols.

<a id="device"></a>
# Connecting equipment

The app can send the chosen rhythm over the network to a compatible training device: a manikin or a monitor. If you have no device, skip this chapter: everything else works without it.

## What to prepare

- Turn the device on. Connect it and the computer to the same network.
- Find out the device's **IP address** (four numbers separated by dots, for example 192.168.1.50) and **port** (one number). They should be shown on the device's screen or in its instructions. If no port is given, try 5001.

<a id="tcp"></a>
## Connect the device

1. Click the gear at the lower right and find “TCP Connection”.
2. Enter the IP address (1) and the port (2). The numbers already in the fields are only an example: replace them with yours.
3. Click **“Connect”** (3).

   ![The connection works, and the button (3) now says “Disconnect”](images/tcp.png){w=72}

**What you should see:** a green dot and the word **“Connected”** (4).

4. If you want the app to connect by itself every time it starts, tick **“Auto-connect on startup”** (5).
5. Click **“CLOSE”**.

> [!NOTE]
> The picture shows the address of a test connection. Yours will be different.

## Send a rhythm to the device

1. Choose a rhythm in **“Teaching”** mode.
2. Click **▷**. The app sends the rhythm and starts it on the device. If you see “Loading the rhythm into the monitor server…”, wait.
3. To stop, click **☐**.

## If the device does not connect

![The device does not answer](images/tcp-wait.png){w=68}

| On the screen | What to do |
|---|---|
| “Waiting…” does not change for a long time | Check that the device is on and in the same network. Check the address and the port. Click **“Disconnect”**, correct the numbers and connect again |
| “Invalid IP Address format” | Enter four numbers separated by dots, without spaces |
| “Port must be 0–65535” | Enter the port as one number without spaces |
| “Connected”, but there is no trace on the device | Click **▷**. If that does not help, disconnect and connect again |

If you contact support, open **“Server message log…”** in the same place and click **“Copy list”**. Paste the copied text into your letter: it tells the specialist what happened.

![The message log is needed only to find faults](images/tcp-log.png){w=76}

<a id="settings"></a>
# Settings

The gear at the lower right opens the **“Settings”** window. Changes take effect at once; you don't need to save them.

## Appearance, language and sound

![The top part of the settings](images/settings-top.png){w=60}

| No. | Setting | What it changes |
|---|---|---|
| (1) | **“App Theme”** | Light or dark background |
| (2) | **“Monitor Grid Scheme”** | The color of the paper. **“Bedside monitor”** is a green trace on black |
| (3) | **“Language”** | English, Russian, Chinese, Spanish or Hindi |
| (4) | **“Screen Resolution / Window Size”** | The size of the window. **“Auto (Fit Display)”** usually works best |
| (5) | **“Sound”** | Volume of the beat sound. **“Check sound”** plays a test sound |
| (6) | **“TCP Connection”** | The link to a [device](#device) |
| (7) | **“CLOSE”** | Closes the window |

![The “Bedside monitor” grid on the left, the light theme with the yellow grid on the right](images/looks.png)

<a id="packs"></a>
## Sets of ECGs, courses and tests

You need these buttons if someone has given you a new set of materials or if you want to save your own.

![The middle part of the settings](images/settings-mid.png){w=60}

| No. | What it is |
|---|---|
| (1) | Log of the link to the device |
| (2) | ECGs: take a set from a file, bring back the original one, save to a file |
| (3) | The same for courses |
| (4) | The same for tests |
| (5) | The 3D heart model |

> [!WARNING]
> Before you change or reset a set, save your own with the export button. Otherwise the materials you created may be lost.

<a id="install"></a>
## Installation

1. Run the file **ECG-Master-12x-Setup.exe** that your supplier gave you.
2. Choose the language **“English”** (1). The app will open in the same language.
3. Choose **“Instructor version (Full)”** (2). The student version has no constructors, so part of this manual does not apply to it.
4. You can leave the folder (3) as it is. Leave the shortcut boxes (4) ticked.
5. Click **“Install”** (5). When Windows asks for permission to make changes, click “Yes”.

   ![The installation window](images/setup.png){w=52}

6. Wait for the message “ECG Master 12x installation completed successfully!”. When asked “Launch simulator now?”, click “Yes”.

You need 64-bit Windows 10 (version 1809 or newer) or Windows 11. An **ECG Master 12x** shortcut appears on the desktop.

<a id="license"></a>
## License and updates

![The bottom part of the settings. Personal data is covered in gray](images/settings-bottom.png){w=52}

Here you see the version number (1), the license button (2), the check for updates (3) and the administrator's sign-in (4), (5).

**To activate a license:**

1. Click **“Activate / Upgrade License Key…”**. If the license has expired, the app offers activation when it starts.
2. If you have a key, enter it (3) and click **“Activate Key Online”** (4). This needs an internet connection.
3. If you have no key, scan the QR code on the **“QR Self-Service”** tab (1) with a phone and send a request. When it has been approved, click **“Check Approval Status”** (5).
4. If you were sent a license file, open the **“Manual Key / File”** tab (2) and load it.

   ![The activation window. The QR code and the computer's number are covered in gray](images/license.png){w=54}

The remaining time of a trial license is shown in the window title, for example “DEMO — 8 days left”.

Change the “Server / Сервер” field only if your supplier asks you to.

**To check for updates**, click **“Check for updates”**. The app says “You have the latest version.” or offers to download a new one.

<a id="admin"></a>
## Administrator mode

You need it if students use the app and only the teacher should change the settings. Only the administrator can also change the [treatment protocols](#protocols) and correct tips directly on the monitor.

1. At the bottom of the **“Settings”** window, find “Administrator”.
2. Make up a PIN, enter it twice and click **“Enable admin mode”**.
3. Untick what should be hidden: modes in the “Screens visible to users” list, groups of settings in the “Features visible to users” list. The **“Teaching”** mode cannot be hidden.
4. Click **“Switch to User mode”**. Whatever you unticked disappears.

To change something again, enter the PIN in the same place and click **“Enter”**. Write the PIN down and keep it somewhere safe: without it you cannot sign in here.

<a id="trouble"></a>
# If something goes wrong

## Start and screen

| What happened | What to do |
|---|---|
| The app asks for activation | Enter a key or send a request: [license](#license) |
| “The computer's date is wrong” | Correct the date and time in the Windows settings and start the app again |
| The app is in another language | Click the gear at the lower right and choose **“English”** in the third group from the top |
| Lectures, questions or the OSCE form are in Russian | They are supplied only in Russian in this version: [details](#language) |
| Button labels are cut off | Maximize the window with the square button in the upper right corner. You can also click the arrows button at the lower right |
| A mode is missing from the list | The administrator has hidden it: [administrator mode](#admin) |

## Trace and tools

| What happened | What to do |
|---|---|
| The trace does not move | Click **▷** at the lower right |
| The trace trembles or drifts | Check whether [interference](#noise) is on: **“Artifacts”** → **“No artifacts”** |
| The trace looks odd and the “Electrodes” button is red | Open [“Electrodes”](#electrodes) and click **“All OK”** |
| The waves are very small | Raise the gain or show fewer leads: [appearance of the trace](#view) |
| The heart in the “3D” window does not beat | Click **▷** at the bottom left of that window. In the **“Conduction”** view this is normal: contraction is off there until you turn it on. If the strip runs but the heart stays still, click **“Contraction”** at the bottom right. If there is no such button, update the app or bring back the built-in model: **“Settings”** → “3D heart model” → **“Reset to default”**. More: [see the heart beat](#heart) |
| There is no sound | Click the speaker button, then check the volume in the settings and in Windows |
| “pQRSt” or “Tips” show nothing | This ECG does not have them yet. Use the ruler |
| “OK” cannot be clicked in a comparison | Choose both a rhythm and a lead: [comparison](#compare) |
| You cannot find an ECG you created | If it has a patient card, look among the [clinical cases](#clinical) by the title of the case |
| A lecture says “ECG unavailable” | This ECG is not in the set. Open a similar rhythm through **“All rhythms”** |
| A flat line after a shock | This is asystole, one of the possible outcomes. Choose the original rhythm in the **“Rhythms”** list again and repeat the [treatment](#treatment) |

## Tests, exam and OSCE

| What happened | What to do |
|---|---|
| A test ended suddenly | You switched to another program or took a screenshot. Close unneeded programs and start a new attempt |
| “No matching questions in the bank…” | Choose a whole section instead of a subsection, or add other types of questions |
| A student is missing | Add them in the [“Students”](#students) mode |
| “This student is already registered.” | Find them in the list on the right: there is no need to enter them again |
| “Assemble ECG” does not work in an exam | Use such questions only in the **“Testing”** mode |
| The OSCE says “No ECGs yet” | Set the correct answers: [OSCE constructor](#oske-ctor) |
| “Learning Quality” is empty | The questions are not linked to sections of the course: [how to link them](#test-link) |

## Exam on phones

| What happened | What to do |
|---|---|
| “No LAN connection found. Connect to Wi-Fi and try again.” | Connect the computer to Wi-Fi and start the session again |
| The QR code scans but the page does not open | Check that the phone is in the same Wi-Fi network, and turn off mobile data and VPN on it |
| The page still does not open | Ask the network administrator to allow devices to see each other and check the Windows firewall. You can also share Wi-Fi from one phone and connect everyone to it |
| The trace on the phone is small | Tap it: it opens separately, and you can enlarge it with two fingers |

## Device

The [“Connecting equipment”](#device) chapter explains what to do if a manikin or a monitor does not connect.

## If nothing helps

Write to the supplier of the app. Give the version number from the **“Settings”** window, describe step by step what you did and what you saw, and add a screenshot (but not during a test or an exam).

<a id="terms"></a>
# Glossary

| Word | What it means |
|---|---|
| Artifact | Interference on an ECG that does not come from the heart |
| Asystole | The heart has stopped: the ECG shows an almost flat line |
| Baseline | The level line from which the height of waves is measured |
| bpm, ms, mV | Beats per minute, milliseconds, millivolts |
| Clinical case | An ECG together with the patient's history |
| CPR | Cardiopulmonary resuscitation: chest compressions and rescue breathing |
| Defibrillation | An electric shock that helps restore the rhythm |
| ECG | Electrocardiogram: a record of the electrical signals of the heart |
| EOS | The app's abbreviation for the electrical axis of the heart: the overall direction of the electrical signal of the ventricles |
| Filter | Processing that removes interference from the picture |
| Gain | The height of the trace. At 10 mm/mV a signal of 1 millivolt is 10 mm tall |
| HR | Heart rate: the number of beats per minute |
| IP address and port | The “address” of a device in the network and the number of the “door” through which to reach it |
| Lead | A record of the heart's signal from a certain side. There are usually 12: I, II, III, aVR, aVL, aVF and V1–V6 |
| OSCE (OSKE in the list of modes) | Objective structured clinical examination: a test of practical skills at stations |
| Pacing | Electrical stimulation: a device sets the rhythm of the heart |
| QR code | A square code that a phone reads with its camera |
| Sinus rhythm | The usual rhythm, set by the sinus node of the heart |
| Treatment protocol | Rules: what to do for each rhythm |
| Ventricular fibrillation | A dangerous chaotic rhythm in which the heart does not pump blood |
| Wave, interval | A wave is a deflection of the trace up or down (P, Q, R, S, T). An interval is the time between two points |
