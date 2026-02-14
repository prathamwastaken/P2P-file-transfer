# Glass P2P - Project Status

**Last Updated:** January 24, 2026
**Current Version:** 6.0.0 (Hybrid Portal Release)

## 🎯 Project Goal
Build the ultimate local network hub for high-speed file transfer, clipboard sharing, and public broadcasting, featuring a hybrid architecture that supports both LAN and WebRTC connections.

## ✅ Core Features Implemented

### 1. Hybrid Portal Architecture
-   **Universal Gateway:** A stunning "LocalSend-style" landing page (`portal.html`) served at the root (`/`).
-   **Smart Routing:** Network users see the Portal (to download the app or use the web version), while the Host PC auto-launches directly into the Native Hub (`/hub`).
-   **Self-Hosting:** The server hosts its own installer (`file transfer.exe`), allowing anyone on the network to download the native app instantly.

### 2. Core Modules
-   **🚀 Direct P2P (Native):** Gigabit-speed LAN transfer using HTTP streams. Features room-based pairing and "Paste to Upload" support.
-   **🌐 WebRTC (Browser):** A fully integrated browser-to-browser transfer module (`/web`) for zero-install sharing. Includes QR code pairing and clipboard support.
-   **📋 Universal Clipboard:** Real-time text sync across devices with a shared history buffer.
-   **📡 Public Share:** A network broadcast bucket with a "Queue & Upload" workflow and drag-and-drop support.

### 3. Polished UX & Mobile Support
-   **Glassy UI:** Consistent "Liquid Glass" theme across all 5 interfaces (Portal, Hub, P2P, WebRTC, Share).
-   **Unified Modals:** Replaced all browser alerts with a custom, globally injected modal system.
-   **Mobile Optimization:** Robust fallback handling for mobile clipboards ("Tap & Paste" modal) and network-ready QR codes that auto-detect the server's IP.

### 4. Host Admin Panel
-   **Control Center:** A secured dashboard (`/admin`) to monitor connected peers, wipe clipboard history, purge public files, or shut down the server.

## 🛠 Tech Stack
-   **Backend:** Node.js, Express, Socket.io, Multer.
-   **Frontend:** Vanilla JS, EJS, CSS3 (Glassmorphism).
-   **WebRTC:** SimplePeer (Mesh networking).
-   **Packaging:** `pkg` (Standalone Windows Executable).

## 🚀 How to Run
1.  **Host:** Run `file transfer.exe` (or `node server.js`). It opens the Hub.
2.  **Peers:** Scan the QR code or visit `http://[HOST_IP]:5001` to access the Portal.

## 🔮 Future Roadmap
1.  **Folder Bundling:** Client-side zipping for folder transfers.
2.  **Private Clipboard:** Encrypted rooms for sensitive text sharing.
3.  **mDNS:** Zero-conf service discovery (e.g., `glass.local`).
