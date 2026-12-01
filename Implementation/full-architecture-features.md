# CardioSimulator: Full Architecture & Features Specification

This document provides a comprehensive overview of the CardioSimulator Android application's architecture, components, and feature set.

## 1. System Architecture

The application follows a modular architecture inspired by Clean Architecture principles, leveraging modern Android technologies.

### 1.1 Core Layers
*   **Domain Layer**: Contains business entities (`Pathology`, `Course`, `Lead`), parsers (`PathologyParser`, `CourseParser`), and core logic (e.g., `DerivedLeads` calculation).
*   **Data Layer**: Handles data persistence and retrieval.
    *   **Repositories**: `PathologyRepository` and `CourseRepository` manage high-level data access.
    *   **Sources**: `AssetPathologySource`, `FilePathologySource`, etc., handle raw file/asset access.
    *   **Preferences**: `DataSourcePrefs` uses Jetpack DataStore for persistent app settings.
    *   **ZIP Utilities**: Specialized classes for extracting and compressing data bundles.
*   **UI Layer**: Built entirely with **Jetpack Compose**.
    *   **Screens**: Top-level UI containers for different operating modes.
    *   **ViewModels**: Manage UI state using `StateFlow` and handle user interactions.
    *   **Components/Panels**: Reusable UI elements (e.g., `Monitor`, `RhythmSelector`).
*   **Network Layer**: Implements a custom TCP protocol (`TcpProtocol`, `TcpMessage`) for communication with a remote ECG simulation hardware/server.

### 1.2 Technology Stack
*   **Language**: Kotlin
*   **UI Framework**: Jetpack Compose
*   **State Management**: ViewModel + Kotlin Coroutines & Flow
*   **Local Storage**: Internal Files Directory, DataStore, SAF (Storage Access Framework)
*   **Networking**: Raw Sockets (TCP)
*   **Image Processing**: Basic bitmap manipulation for trace extraction.

---

## 2. Operating Modes (Screens)

The application revolves around several operating modes, each serving a specific educational or administrative purpose.

### 2.1 Teaching Mode (`TeachingScreen`)
*   **Purpose**: primary learning environment.
*   **Features**:
    *   **Rhythm Selection**: Slide-out drawer for browsing and selecting ECG pathologies.
    *   **Course Integration**: Access to structured courses and lectures.
    *   **Lecture Viewer**: Full-screen or overlay view for HTML/Markdown-based lectures with embedded ECG references.
    *   **Live Monitor**: Real-time rendering of the selected pathology.
    *   **Comparison Mode**: Side-by-side comparison of different rhythms with customizable presets.

### 2.2 Pathology Constructor (`ConstructorScreen`)
*   **Purpose**: Advanced editor for creating and modifying ECG pathologies.
*   **Features**:
    *   **Multi-Lead Editing**: Edit raw ADC samples for all 12 leads.
    *   **Toolbox**:
        *   *Select*: Basic navigation and point selection.
        *   *Trace*: Manual drawing/smoothing of ECG waveforms.
        *   *Position*: Overlay waveforms on reference images for precise tracing.
    *   **Auto-Detect**: Image-to-trace conversion helper.
    *   **Derived Leads**: Automatically calculate dependent leads (e.g., aVR, aVL, aVF) from independent ones (I, II, V2, V6).
    *   **Significant Points**: Mark P-waves, QRS complexes, and T-waves for rhythm analysis.
    *   **Undo/Redo**: 20-level deep history per lead.
    *   **Versioning**: Duplicate and rename pathologies.

### 2.3 Course Constructor (`CourseConstructorScreen`)
*   **Purpose**: Tool for authors to build educational content.
*   **Features**:
    *   **Hierarchical Management**: Create and manage Courses and their constituent Lectures.
    *   **Block Editor**: Visual editor for building lectures using:
        *   Headers (H1, H2)
        *   Text Paragraphs
        *   Images
        *   Math (KaTeX)
        *   ECG References (link to specific pathologies)
        *   Raw HTML/Tables
    *   **Live Preview**: Real-time rendering of the lecture as it would appear to the student.
    *   **Quiz Support**: Creation of interactive quiz tables with persistent answer keys.

### 2.4 Assessment Modes (`Testing`, `Examination`, `OSKE`)
*   **Purpose**: Evaluating student knowledge.
*   **Features**:
    *   Simplified monitor views.
    *   Integration with testing protocols (e.g., randomized pathologies, hidden labels).

---

## 3. Core Features

### 3.1 ECG Rendering Engine
*   **High Performance**: Custom rendering pipeline for smooth 60fps waveform display.
*   **Visual Customization**:
    *   **Grid Schemes**: Support for standard, millimetric, and dark grids.
    *   **Adjustable Speed**: 12.5mm/s, 25mm/s, 50mm/s.
    *   **Adjustable Scale**: 1.0f to 5.0f (mV/cm equivalent).
    *   **Layouts**: Support for 1, 6, or 12 lead grid layouts.

### 3.2 TCP Synchronization
*   **Remote Control**: Start/Stop commands sent to simulation hardware.
*   **Cloud-like Sync**: Automatically uploads the current Pathology or Course ZIP bundle to the server upon connection.
*   **Status Monitoring**: Real-time connection state tracking (Connected, Connecting, Error).

### 3.3 Data Management (ZIP Bundles)
*   **Portability**: All data is stored in standard ZIP archives (`Pathologies.zip`, `Courses.zip`).
*   **Import/Export**: Easily move data between devices using SAF.
*   **Seeding**: Automatic extraction of bundled sample data on first run.

---

## 4. UI/UX Philosophy
*   **Desktop-on-Mobile**: The app uses a "panel-based" layout (Top/Bottom control bars, Side drawers) designed for tablets or high-resolution landscape devices.
*   **Information Density**: Prioritizes visual data (ECG traces) while keeping controls accessible via drawers.
*   **Interactive Feedback**: Uses overlays and dialogs (e.g., `SettingsDialog`, `ComparisonPresetsDialog`) to keep the user in context.
