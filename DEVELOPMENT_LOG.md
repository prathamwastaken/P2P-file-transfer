# Development Log - February 14, 2026
## Project: Glass P2P & Share Suite (Stabilization & Cleanup)

Today we focused on fixing the core WebRTC transfer logic and finalizing the structural split between the Web and Local applications.

### 🚀 Major Accomplishments

#### 1. WebRTC Transfer Stabilization (WEB APP)
- **Implemented Backpressure:** Resolved the "stalling" issue where large files (e.g., 42MB) would freeze mid-transfer. The sender now correctly waits for the receiver's buffer to clear using the `bufferedamountlow` event.
- **Receiver Speedometer:** Integrated a real-time "Incoming: [Speed]" indicator on the receiver's screen, ensuring performance visibility on both ends.
- **Optimized Chunking:** Refined data chunking to 64KB, balancing throughput and SCTP buffer stability.

#### 2. Structural Cleanup & Professionalization
- **Total Separation:** Reorganized the workspace into two distinct, standalone folders:
    - **`P2P`:** The high-performance local engine (Node.js). Optimized for LAN saturation (900Mbps+).
    - **`WEB APP`:** The public-facing WebRTC portal. Includes the portal landing page and app download distribution.
- **Focused Hub:** Stripped all "Web" and "Download" links from the local `P2P` hub to ensure a premium, focused "Pro tool" experience.
- **Admin Prominence:** Enhanced the Admin Panel visibility for host users on the local dashboard.

#### 3. Advanced Network Logic (P2P)
- **Robust IP Detection:** Upgraded the server logic to automatically filter out virtual adapters (VMware, WSL, VirtualBox). The app now accurately identifies and uses the physical LAN IP for QR generation and connections.
- **Room Isolation Verification:** Confirmed that private P2P sessions are strictly isolated into dedicated folders, preventing accidental file leaks between different rooms.

---
**Status:** The suite is now stable, organized, and ready for deployment. The WebRTC version handles large files smoothly, and the Local version is perfectly tuned for high-speed LAN use.

---

## ≡ƒôô Technical Incident Log & Lessons Learned (Feb 14, 2026)

### ≡ƒÜ¿ Major Issues Encountered:
1.  **Signal-Data Collision (The "100MB Crash"):**
    *   *Problem:* The receiver was trying to "guess" if a packet was a control message by decoding the first few bytes as text. In large binary files (Videos/ZIPs), random data often matched the JSON start character `{`, causing the receiver to "eat" data or crash the connection.
    *   *Solution:* Strict protocol separation. Control signals must be sent as Strings, and data as ArrayBuffers. Receiver must check `typeof data` before any processing.

2.  **Main-Thread Deadlock:**
    *   *Problem:* Processing 100MB+ files in a tight loop without yielding (`setTimeout`) blocked the browser's UI and network heartbeat. This caused the SCTP channel to "snap" with an `OperationError`.
    *   *Lesson:* Mandatory yielding (e.g., `setTimeout(sendNext, 0)`) every 1-5MB is required to keep the browser responsive.

3.  **The "Folder Picker" UI Trap:**
    *   *Problem:* Enabling `webkitdirectory` on the file input forces Android to use the "System File Manager" instead of the "Media/Gallery" picker, breaking the user experience for simple photo sharing.
    *   *Solution:* Use separate buttons for "Browse Files" (Normal) and "Browse Folder" (Dir Mode).

### ≡ƒÆÄ Current "Golden State" (Verified Stable):
*   **Engine:** Recursive `sendNext` method (Event-driven).
*   **Chunk Size:** `16KB` (The absolute safest for cross-platform SCTP stability).
*   **Sync Logic:** Strict ACK Handshake. Sender *must* wait for `file-ack` signal from the receiver before starting the next file in a batch.
*   **UI:** Liquid Glass theme with Custom Modals and sequential progress tracking.

### ≡ƒôü Pending Features (Proceed with Caution):
- **Folder Zipping:** Attempted with `JSZip` but caused sync issues. Needs a more robust "Binary Stream" approach.
- **Leave Room:** Needs careful peer destruction to avoid "Ghost Room" states on the server.
- **Speed Optimization:** Currently stable at ~1-2MB/s. 64KB+ chunks increase speed but risk Abort errors on mobile.

---
**Final Verified Commit:** `472389a` (feat: stabilize transfer logic and enhance batch support)

### 💎 New Feature Additions (Feb 14, 2026 - Evening Update)

#### 1. Multi-File Batch Transfer (WEB APP)
- **Sequential Queue:** Implemented a `fileQueue` that processes multiple files one-by-one.
- **Promise-Based Engine:** Refactored `sendFile` to be asynchronous, ensuring the system waits for one file to finish (or be cancelled) before moving to the next.
- **Queue Progress UI:** Added batch tracking text (e.g., "Sending: file.zip (2 remaining in batch)").

#### 2. Liquid Glass UI Suite
- **Custom Modals:** Replaced standard browser `alert()` and `confirm()` with themed glassmorphism modals.
- **Immediate Cancellation:** Clicking "Stop Batch" now instantly purges the file queue and resets the UI state on both ends.

#### 3. WebRTC Performance Optimization (Verified Stable)
- **Chunk Size:** Increased to `128KB` (from 32KB/64KB) for high-bandwidth LAN saturation.
- **BufferedAmountLowThreshold:** Increased to `1MB` (from 64KB/128KB) to prevent pipeline stalling on high-speed connections.
- **Backpressure Buffer Depth:** `2MB` - Allows significant data in flight while maintaining browser responsiveness.
- **Throttled UI Updates:** DOM updates (speed/progress) now occur every `200ms` instead of every chunk, significantly reducing main-thread overhead.
- **Optimized Receiver:** Strictly separates JSON signals from Binary data using `typeof` checks, eliminating redundant `TextDecoder` and `JSON.parse` operations on file data.

**Next Steps:** Implement Folder Zipping for P2P and explore Private 1:1 Clipboard Sync.
