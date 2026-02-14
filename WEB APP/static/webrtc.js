const socket = io();

// Global State
let peer = null;
let currentRoom = null;
let isTransferring = false;
let fileQueue = []; 
let signalBuffer = []; 
let currentAckResolver = null; // Resolver for the handshake sync

document.addEventListener("DOMContentLoaded", () => {
    // UI Elements
    const createRoomBtn = document.getElementById('create-room');
    const joinRoomBtn = document.getElementById('join-room');
    const roomCodeInput = document.getElementById('room-code-input');
    const roomInfoDiv = document.getElementById('room-info');
    const roomCodeSpan = document.getElementById('room-code');
    const qrCodeDiv = document.getElementById('qr-code');
    const fileTransferDiv = document.getElementById('file-transfer');
    const roomCreationDiv = document.getElementById('room-creation');
    const roomJoiningDiv = document.getElementById('room-joining');
    const statusLogDiv = document.getElementById('status-log');
    const dropArea = document.getElementById('drop-area');
    const fileInput = document.getElementById('file-input');
    const browseBtn = document.getElementById('browse-btn');
    const pasteBtn = document.getElementById('paste-btn');
    const copyUrlBtn = document.getElementById('copy-url');
    const clearLogsBtn = document.getElementById('clear-logs');
    const statusDot = document.getElementById('status-dot');
    const statusText = document.getElementById('status-text');
    const cancelTransferBtn = document.getElementById('cancel-transfer-btn');

    // --- Helper Functions ---
    function log(msg) {
        const time = new Date().toLocaleTimeString();
        statusLogDiv.innerHTML += `<div>[${time}] ${msg}</div>`;
        statusLogDiv.scrollTop = statusLogDiv.scrollHeight;
    }

    function updateStatusIndicator(state) {
        switch (state) {
            case 'waiting': statusDot.style.background = '#bbb'; statusText.textContent = 'Waiting for peer...'; break;
            case 'connected': statusDot.style.background = '#34a853'; statusText.textContent = 'Peer Connected'; break;
            case 'disconnected': statusDot.style.background = '#ea4335'; statusText.textContent = 'Peer Disconnected'; break;
            case 'error': statusDot.style.background = '#fbbc05'; statusText.textContent = 'Connection Error'; break;
        }
    }

    function formatBytes(bytes, decimals = 2) {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(decimals)) + ' ' + ['Bytes', 'KB', 'MB', 'GB', 'TB'][i];
    }

    // --- Event Listeners ---

    createRoomBtn.onclick = () => socket.emit('webrtc-create-room');
    
    joinRoomBtn.onclick = () => {
        const roomCode = roomCodeInput.value.trim();
        if (roomCode) joinRoom(roomCode);
    };

    browseBtn.onclick = () => {
        if (isTransferring) return window.showGlassModal({ title: "Transfer in Progress", text: "Please wait for current batch to finish.", showCancel: false });
        fileInput.click();
    };

    clearLogsBtn.onclick = () => statusLogDiv.innerHTML = '';

    copyUrlBtn.onclick = () => {
        const roomUrl = `${window.location.origin}${window.location.pathname}?room=${currentRoom}`;
        navigator.clipboard.writeText(roomUrl).then(() => {
            const originalText = copyUrlBtn.textContent;
            copyUrlBtn.textContent = 'Copied!';
            setTimeout(() => copyUrlBtn.textContent = originalText, 2000);
        });
    };

    cancelTransferBtn.onclick = () => {
        window.showGlassModal({
            title: "Cancel Batch",
            text: "Are you sure you want to cancel the remaining files?",
            yesText: "Stop Batch",
            noText: "Continue",
            onYes: () => handleCancelTransfer(true)
        });
    };

    fileInput.onchange = (e) => {
        if (e.target.files.length) handleFileSelect(Array.from(e.target.files));
    };

    // --- WebRTC Logic ---

    function joinRoom(roomCode) {
        log(`Joining room: ${roomCode}...`);
        socket.emit('webrtc-join-room', roomCode);
    }

    function handleFileSelect(files) {
        if (!peer || !peer.connected) return window.showGlassModal({ title: "Not Connected", text: "Connect a peer first!", showCancel: false });
        
        fileQueue.push(...files);
        if (!isTransferring) {
            processNextInQueue();
        } else {
            log(`➕ Added ${files.length} file(s) to queue.`);
        }
    }

    async function processNextInQueue() {
        if (fileQueue.length === 0) {
            isTransferring = false;
            cancelTransferBtn.classList.add('hidden');
            log("✨ Batch complete.");
            return;
        }

        isTransferring = true;
        const file = fileQueue.shift();
        const remaining = fileQueue.length;
        const batchInfo = remaining > 0 ? ` (${remaining} remaining)` : "";
        
        await sendFile(file, batchInfo);
        
        // Brief pause to allow the event loop to clear
        setTimeout(processNextInQueue, 100); 
    }

    function handleCancelTransfer(initiatedLocally) {
        if (!isTransferring) return;
        isTransferring = false;
        fileQueue = []; 
        
        if (currentAckResolver) {
            currentAckResolver();
            currentAckResolver = null;
        }

        if (initiatedLocally && peer && peer.connected) {
            try { peer.send(JSON.stringify({ type: 'file-cancel' })); } catch(e){}
        }
        log(initiatedLocally ? "🚫 Batch cancelled by you." : "🚫 Batch cancelled by peer.");
        
        if (pCont) pCont.style.display = 'none';
        const t = document.getElementById('progress-title');
        if (t) t.style.display = 'none';
        
        cancelTransferBtn.classList.add('hidden');
        document.getElementById('transfer-speed').textContent = '';
    }

    async function sendFile(file, batchInfo) {
        return new Promise(async (resolve) => {
            if (!peer || !peer.connected || !peer._channel) { resolve(); return; }
            
            cancelTransferBtn.classList.remove('hidden');
            log(`⬆ Sending: ${file.name}${batchInfo}`);
            
            const channel = peer._channel;
            channel.bufferedAmountLowThreshold = 128 * 1024; // 128KB threshold for smoother flow

            const sendSignal = (obj) => {
                if (channel.readyState === 'open') {
                    try { peer.send(JSON.stringify(obj)); return true; } catch(e) { return false; }
                }
                return false;
            };

            // 1. Send Start Signal
            if (!sendSignal({ type: 'file-start', fileName: file.name, fileType: file.type, fileSize: file.size })) {
                resolve(); return;
            }

            const chunkSize = 32 * 1024; // 32KB: Stable & efficient
            let offset = 0;
            let startTime = Date.now();
            createProgressBar(`Sending: ${file.name}${batchInfo}`);

            // 2. Send Chunks
            while (offset < file.size && isTransferring && peer.connected) {
                if (channel.bufferedAmount > channel.bufferedAmountLowThreshold * 2) {
                    await new Promise(r => {
                        channel.onbufferedamountlow = () => {
                            channel.onbufferedamountlow = null;
                            r();
                        };
                    });
                }

                if (channel.readyState !== 'open') break;

                const slice = file.slice(offset, offset + chunkSize);
                try {
                    const buffer = await slice.arrayBuffer();
                    peer.send(buffer);
                    offset += buffer.byteLength;
                    
                    const duration = (Date.now() - startTime) / 1000;
                    const speed = offset / duration;
                    document.getElementById('transfer-speed').textContent = `Speed: ${formatBytes(speed)}/s`;
                    updateProgressBar(offset, file.size);
                } catch (err) {
                    log(`❌ Send Error: ${err}`);
                    break;
                }
            }

            if (!isTransferring || !peer.connected) { resolve(); return; }

            // 3. Send End Signal
            sendSignal({ type: 'file-end', fileName: file.name });
            log(`✅ Data sent for ${file.name}. Waiting for receiver...`);

            // 4. Guaranteed Handshake (Wait for Receiver Ready)
            const safetyTimeout = setTimeout(() => {
                if (currentAckResolver === resolveAck) {
                    log("⏳ Receiver timed out, continuing...");
                    currentAckResolver = null;
                    resolve();
                }
            }, 5000);

            const resolveAck = () => {
                clearTimeout(safetyTimeout);
                log(`🏁 Receiver confirmed: ${file.name}`);
                if (fileQueue.length === 0) resetProgressBar();
                resolve();
            };

            currentAckResolver = resolveAck;
        });
    }

    // --- Socket Handlers ---

    socket.on('room-created', (roomCode) => { log(`Room created: ${roomCode}`); setupRoomUI(roomCode); });
    socket.on('room-joined', (roomCode) => { log(`Joined room: ${roomCode}`); setupRoomUI(roomCode); });
    socket.on('room-not-found', () => { window.showGlassModal({ title: "Error", text: "Room not found", showCancel: false }); });
    
    socket.on('start-webrtc', (users) => {
        log(`📡 Initializing WebRTC...`);
        if (peer) peer.destroy();
        
        peer = new SimplePeer({
            initiator: users[0] === socket.id,
            trickle: true,
            config: { iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' },
                { urls: 'stun:stun2.l.google.com:19302' },
                { urls: 'stun:stun3.l.google.com:19302' },
                { urls: 'stun:stun.services.mozilla.com' }
            ] }
        });

        peer.on('signal', data => {
            const recipient = users.find(u => u !== socket.id);
            socket.emit('webrtc-signal', { to: recipient, data });
        });

        peer.on('connect', () => { 
            log('✅ P2P Connected!'); 
            updateStatusIndicator('connected');
            if (peer._channel) peer._channel.bufferedAmountLowThreshold = 128 * 1024;
        });
        peer.on('close', () => { log('🚪 Peer closed.'); updateStatusIndicator('disconnected'); if(isTransferring) handleCancelTransfer(false); });
        peer.on('error', err => { log(`❌ WebRTC Error: ${err}`); updateStatusIndicator('error'); });

        let incomingMeta = null;
        let chunks = [];
        let received = 0;
        let receiveStartTime = 0;

        peer.on('data', data => {
            let msg = null;
            try { 
                let text = null;
                if (typeof data === 'string') text = data;
                else {
                    const uint8 = (data instanceof Uint8Array) ? data : new Uint8Array(data);
                    if (uint8[0] === 123) text = new TextDecoder().decode(data);
                }
                if (text && text.startsWith('{')) msg = JSON.parse(text);
            } catch(e){}

            if (msg) {
                if (msg.type === 'file-start') {
                    isTransferring = true;
                    cancelTransferBtn.classList.remove('hidden');
                    incomingMeta = msg; chunks = []; received = 0;
                    receiveStartTime = Date.now();
                    log(`⬇ Receiving: ${msg.fileName}`);
                    createProgressBar(`Receiving: ${msg.fileName}`);
                } else if (msg.type === 'file-end') {
                    saveFile(incomingMeta, chunks);
                    log(`✅ Received: ${incomingMeta.fileName}`);
                    // Immediate Acknowledgment to Sender
                    try { peer.send(JSON.stringify({ type: 'file-ack' })); } catch(e){}
                    incomingMeta = null; chunks = [];
                    if (fileQueue.length === 0) resetProgressBar();
                    document.getElementById('transfer-speed').textContent = '';
                } else if (msg.type === 'file-ack') {
                    if (currentAckResolver) {
                        const res = currentAckResolver;
                        currentAckResolver = null;
                        res();
                    }
                } else if (msg.type === 'file-cancel') {
                    handleCancelTransfer(false);
                }
            } else {
                if (!isTransferring) return;
                chunks.push(data);
                received += data.byteLength;
                const duration = (Date.now() - receiveStartTime) / 1000;
                if (duration > 0) {
                    const speed = received / duration;
                    document.getElementById('transfer-speed').textContent = `Incoming: ${formatBytes(speed)}/s`;
                }
                updateProgressBar(received, incomingMeta ? incomingMeta.fileSize : 0);
            }
        });

        if (signalBuffer.length > 0) {
            signalBuffer.forEach(data => peer.signal(data));
            signalBuffer = [];
        }
    });

    socket.on('webrtc-signal', data => { 
        if (peer) peer.signal(data); 
        else signalBuffer.push(data);
    });

    socket.on('peer-disconnected', () => { log('Peer disconnected.'); updateStatusIndicator('disconnected'); if(peer) peer.destroy(); peer=null; });

    // --- UI Logic ---

    function setupRoomUI(code) {
        currentRoom = code;
        roomCreationDiv.style.display = 'none';
        roomJoiningDiv.style.display = 'none';
        roomInfoDiv.style.display = 'block';
        fileTransferDiv.style.display = 'block';
        roomCodeSpan.textContent = code;
        updateStatusIndicator('waiting');
        qrCodeDiv.innerHTML = '';
        try {
            const port = window.location.port;
            const protocol = window.location.protocol;
            const networkUrl = `${protocol}//${SERVER_IP}:${port}/web?room=${code}`;
            const qr = qrcode(0, 'L');
            qr.addData(networkUrl);
            qr.make();
            qrCodeDiv.innerHTML = qr.createImgTag();
        } catch (e) { console.error(e); }
    }

    let pBar = null;
    let pCont = null;

    function createProgressBar(label) {
        if (!pCont) {
            pCont = document.createElement('div'); pCont.className = 'progress-container';
            const t = document.createElement('div'); t.id = 'progress-title';
            pBar = document.createElement('div'); pBar.className = 'progress-bar';
            pCont.appendChild(pBar);
            fileTransferDiv.prepend(pCont); fileTransferDiv.prepend(t);
        }
        const title = document.getElementById('progress-title');
        title.textContent = label;
        title.style.display = 'block';
        pCont.style.display = 'block'; pBar.style.width = '0%';
    }

    function updateProgressBar(cur, tot) { if(pBar && tot > 0) pBar.style.width = `${(cur/tot)*100}%`; }
    function resetProgressBar() { 
        if(pCont) {
            setTimeout(() => {
                if (!isTransferring) {
                    pCont.style.display='none';
                    const t = document.getElementById('progress-title');
                    if (t) t.style.display = 'none';
                }
            }, 2000);
        }
    }

    function saveFile(meta, data) {
        if (!meta || !data.length) return;
        const url = URL.createObjectURL(new Blob(data, { type: meta.fileType }));
        const div = document.createElement('div'); div.className = 'download-item';
        div.innerHTML = `<span>${meta.fileName}</span><a href="${url}" download="${meta.fileName}" class="download-link">Download</a>`;
        document.getElementById('download-links').appendChild(div);
    }

    const params = new URLSearchParams(window.location.search);
    const r = params.get('room');
    if (r) { roomCodeInput.value = r; joinRoom(r); }
});

/* --- Global Glass Modal Implementation --- */
(function() {
    if (!document.getElementById('glass-modal')) {
        const modalHtml = `
            <div id="glass-modal" class="modal-overlay" style="display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.6); backdrop-filter: blur(8px); z-index: 9999; align-items: center; justify-content: center;">
                <div class="modal" style="background: rgba(255, 255, 255, 0.1); backdrop-filter: blur(20px); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 24px; padding: 30px; width: 90%; max-width: 400px; color: white; text-align: center; box-shadow: 0 25px 50px rgba(0,0,0,0.5);">
                    <div id="gm-title" style="font-size: 1.5rem; font-weight: bold; margin-bottom: 15px;">Notice</div>
                    <div id="gm-text" style="font-size: 1rem; margin-bottom: 25px; opacity: 0.8; line-height: 1.5;">...</div>
                    <div class="modal-actions" style="display: flex; gap: 15px; justify-content: center;">
                        <button id="gm-btn-no" style="background: rgba(255, 255, 255, 0.1); border: 1px solid rgba(255, 255, 255, 0.2); color: white; padding: 10px 20px; border-radius: 12px; cursor: pointer;">Cancel</button>
                        <button id="gm-btn-yes" style="background: linear-gradient(135deg, #ff5252 0%, #ff1744 100%); border: none; color: white; padding: 10px 20px; border-radius: 12px; cursor: pointer; font-weight: bold; box-shadow: 0 4px 15px rgba(255, 82, 82, 0.3);">OK</button>
                    </div>
                </div>
            </div>
        `;
        document.body.insertAdjacentHTML('beforeend', modalHtml);
    }
    const modalEl = document.getElementById('glass-modal');
    const titleEl = document.getElementById('gm-title');
    const textEl = document.getElementById('gm-text');
    const btnYes = document.getElementById('gm-btn-yes');
    const btnNo = document.getElementById('gm-btn-no');
    let currentYesCallback = null;
    let currentNoCallback = null;
    btnYes.onclick = () => { modalEl.style.display = 'none'; if (currentYesCallback) currentYesCallback(); };
    btnNo.onclick = () => { modalEl.style.display = 'none'; if (currentNoCallback) currentNoCallback(); };
    window.showGlassModal = function({ title = "Notice", text = "", yesText = "OK", noText = "Cancel", onYes = null, onNo = null, showCancel = true }) {
        currentYesCallback = onYes; currentNoCallback = onNo; titleEl.textContent = title; textEl.textContent = text;
        btnYes.textContent = yesText; btnNo.textContent = noText; modalEl.style.display = 'flex';
        btnNo.style.display = showCancel ? 'inline-block' : 'none';
    };
})();