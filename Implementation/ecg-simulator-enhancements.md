# Plan: ECG Simulator Enhancements and Course Constructor Updates

## Objective
To simplify the process of creating custom ECG pathologies for medical professionals, resolve existing bugs in the Constructor, and enhance the Course Constructor with a raw HTML injection mode.

## Immediate Task
- Copy this plan document to `E:\VLN_Project\Data\docs\ecg-simulator-enhancements.md`. No other code changes will be made at this time.

## Background & Motivation
The current method of defining ECG pathologies by manually moving 500 individual points is tedious and resembles an engineering tool rather than a medical application. Transitioning to a library-based approach where users can insert and adjust standard ECG artifacts (P, QRS, T waves) will significantly improve usability for doctors. Additionally, bugs preventing the saving of new ECG names need addressing, and the course material injection process needs an "All in One" mode to accommodate AI-generated HTML pages.

## Scope & Impact
- **Constructor Application (`CardioSimulatorwin`):** Extensive frontend/UI updates to introduce the ECG artifact library, full 12-lead screen, and Play/Stop features. Bug fixes for saving data. (Requires adding this directory to the workspace).
- **Data Pipeline (`E:\VLN_Project\Data`):** Updates to the Python course builder scripts (`build_courses.py`, `build_courses_html.py`) to support raw HTML pass-through.

## Proposed Solution
Develop an interactive frontend for the ECG Constructor that mathematically generates wave components (ported from `points_generator.py`) allowing users to insert, scale (width/height), and position artifacts on a 12-lead baseline. Implement a raw HTML block parser in the course build scripts.

## Alternatives Considered
- **Backend Scripting for Artifacts:** Generating the 500 points via a Python backend based on a text config. *Rejected* in favor of an interactive frontend because it lacks the immediate visual feedback crucial for doctors.

## Phased Implementation Plan

### Phase 1: Preparation and Bug Fixes
1. Add the `CardioSimulatorwin` directory to the Gemini workspace.
2. Investigate and resolve the bug preventing new ECG names from saving in the Constructor.
3. Review and stabilize the existing manual point manipulation logic.

### Phase 2: Interactive ECG Artifact Library
1. Implement a "Create New" function in the Constructor UI that initializes a new pathology with 12 leads, each containing 500 points at the baseline value (1024).
2. Port the waveform mathematical models (sine waves for P/U, Gaussian curves for T, etc.) from `points_generator.py` to the Constructor's frontend language.
3. Build the UI components (Artifact Library Panel) allowing users to select an artifact.
4. Implement placement logic to overlay the selected artifact onto the baseline.
5. Add UI controls (sliders/inputs) to dynamically adjust the width, height, and offset of the selected artifact.

### Phase 3: Simulator UI Enhancements
1. Develop a "Full Screen" layout to display all 12 leads concurrently.
2. Implement "Play/Stop" animation controls to simulate the sweeping ECG trace.

### Phase 4: Course Constructor "All in One" Mode
1. Introduce a new input field/mode in the Course UI to accept full HTML pages.
2. Update the parsing logic in `build_courses.py` and `build_courses_html.py` to recognize a new block type (e.g., ` ```html `) and embed it directly into the output without escaping its tags.
