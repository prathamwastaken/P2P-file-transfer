document.addEventListener("DOMContentLoaded", function () {
    const dropArea = document.getElementById("drop-area");
    
    // Only run upload logic if drop-area exists (i.e., we are on the transfer page)
    if (!dropArea) return;

    let selectedFiles = [];
    const uploadControllers = new Map();
    let activeUploads = 0;
    let fileProgress = new Map();

    const fileInput = document.getElementById("file-input");
    const folderInput = document.getElementById("folder-input");
    const browseFolderBtn = document.getElementById("browse-folder-btn");
    const zipBatchCheck = document.getElementById("zip-batch-check");
    
    const uploadBtn = document.getElementById("upload-btn");
    const pasteBtn = document.getElementById("paste-btn");
    const cancelBtn = document.getElementById("cancel-btn");
    const fileList = document.getElementById("file-list");
    const progressBar = document.getElementById("progress-bar");
    const progressContainer = document.getElementById("progress-container");
    const uploadStatus = document.getElementById("upload-status");

    let isProcessing = false; // Flag for zipping/processing

    progressContainer.style.display = "none";
    cancelBtn.style.display = "none";

    // Handle Folder Button
    if (browseFolderBtn && folderInput) {
        browseFolderBtn.addEventListener('click', () => {
            if (isProcessing) return;
            folderInput.click();
        });
        folderInput.addEventListener('change', () => {
            if (folderInput.files.length > 0) handleFiles(folderInput.files);
        });
    }

    // Handle Paste Button
    if (pasteBtn) {
        pasteBtn.addEventListener('click', async () => {
            try {
                // Try modern API first (Works on localhost/HTTPS)
                const items = await navigator.clipboard.read();
                const pastedFiles = [];
                for (const item of items) {
                    if (item.types.includes('image/png')) {
                        const blob = await item.getType('image/png');
                        pastedFiles.push(new File([blob], `pasted_image_${Date.now()}.png`, { type: 'image/png' }));
                    } else if (item.types.includes('text/plain')) {
                        const blob = await item.getType('text/plain');
                        pastedFiles.push(new File([blob], `pasted_text_${Date.now()}.txt`, { type: 'text/plain' }));
                    }
                }
                if (pastedFiles.length > 0) await handleFiles(pastedFiles);
                else window.showGlassModal({title: "Empty", text: "Clipboard is empty or format not supported."});
            } catch (err) {
                // Fallback for HTTP/Mobile
                console.warn("Clipboard API failed, trying manual paste:", err);
                handleManualPaste();
            }
        });
    }

    function handleManualPaste() {
        const existingPasteModal = document.getElementById('paste-modal');
        if (existingPasteModal) existingPasteModal.remove();

        const modalHtml = `
            <div id="paste-modal" class="modal-overlay" style="display: flex; align-items: center; justify-content: center;">
                <div class="modal" style="background: rgba(0, 0, 0, 0.85); backdrop-filter: blur(16px); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 16px; padding: 25px; width: 90%; max-width: 400px; color: white; text-align: center;">
                    <div style="font-size: 1.2rem; font-weight: bold; margin-bottom: 15px;">Paste Content</div>
                    <div style="margin-bottom: 15px; opacity: 0.8; font-size: 0.9rem;">
                        Tap box & paste, or select a file.
                    </div>
                    
                    <div id="paste-target" contenteditable="true" style="width: 100%; height: 80px; background: rgba(255,255,255,0.1); border: 2px dashed rgba(255,255,255,0.3); border-radius: 8px; display: flex; align-items: center; justify-content: center; outline: none; overflow: hidden; box-sizing: border-box; margin-bottom: 15px; color: white; text-align: left; padding: 10px;"></div>

                    <input type="file" id="manual-file-input" style="display: none;">
                    
                    <div style="display: flex; gap: 10px; justify-content: center; flex-wrap: wrap;">
                        <button id="manual-done-btn" class="primary" style="padding: 8px 15px; font-size: 0.9rem;">✅ Done</button>
                        <button id="manual-select-btn" class="secondary" style="padding: 8px 15px; font-size: 0.9rem;">📂 Select File</button>
                        <button id="close-paste-modal" class="secondary" style="padding: 8px 15px; font-size: 0.9rem;">Cancel</button>
                    </div>
                </div>
            </div>
        `;
        document.body.insertAdjacentHTML('beforeend', modalHtml);

        const modal = document.getElementById('paste-modal');
        const target = document.getElementById('paste-target');
        const closeBtn = document.getElementById('close-paste-modal');
        const selectBtn = document.getElementById('manual-select-btn');
        const doneBtn = document.getElementById('manual-done-btn');
        const fileInput = document.getElementById('manual-file-input');

        // Focus for paste
        setTimeout(() => target.focus(), 100);

        closeBtn.onclick = () => modal.remove();
        modal.onclick = (e) => { if(e.target === modal) modal.remove(); };

        // Handle File Selection
        selectBtn.onclick = () => fileInput.click();
        fileInput.onchange = async () => {
            if (fileInput.files.length > 0) {
                await handleFiles(fileInput.files);
                modal.remove();
            }
        };

        // Handle Manual Text Entry / Failed Paste Events
        doneBtn.onclick = async () => {
            const text = target.innerText.trim();
            if (text) {
                const blob = new Blob([text], { type: "text/plain" });
                await handleFiles([new File([blob], `pasted_text_${Date.now()}.txt`, { type: "text/plain" })]);
                modal.remove();
            } else {
                modal.remove(); // Just close if empty
            }
        };

        // Handle Paste
        target.addEventListener('paste', async (e) => {
            // We allow the default for text so it appears in the box, but we intercept for files/images
            const items = e.clipboardData.items;
            const files = [];
            let hasFiles = false;

            for (let i = 0; i < items.length; i++) {
                if (items[i].type.indexOf("image") !== -1) {
                    hasFiles = true;
                    const blob = items[i].getAsFile();
                    files.push(new File([blob], `pasted_image_${Date.now()}.png`, { type: items[i].type }));
                }
            }

            if (hasFiles) {
                e.preventDefault(); // Stop image binary from trying to render as text
                await handleFiles(files);
                modal.remove();
            }
            // If it's just text, let it paste into the box, then user clicks "Done"
        });
    }

    // Drag & Drop event handling
    ["dragenter", "dragover"].forEach(event => {
        dropArea.addEventListener(event, (e) => {
            e.preventDefault();
            dropArea.classList.add("highlight");
        });
    });

    ["dragleave", "drop"].forEach(event => {
        dropArea.addEventListener(event, (e) => {
            e.preventDefault();
            dropArea.classList.remove("highlight");
        });
    });

    dropArea.addEventListener("drop", (e) => handleFiles(e.dataTransfer.files));
    fileInput.addEventListener("change", () => handleFiles(fileInput.files));
    dropArea.addEventListener("click", () => {
        if (isProcessing) return;
        fileInput.click();
    });

    async function handleFiles(files) {
        if (isProcessing) return;
        
        const zipEnabled = zipBatchCheck && zipBatchCheck.checked;
        
        if (zipEnabled && files.length > 0) {
            isProcessing = true;
            uploadStatus.innerHTML = `📦 Zipping ${files.length} items...`;
            progressContainer.style.display = "block";
            progressBar.style.width = "0%";
            
            try {
                const zipData = {};
                for (let i = 0; i < files.length; i++) {
                    const file = files[i];
                    // Update progress during zipping (simulated)
                    const percent = Math.round((i / files.length) * 100);
                    progressBar.style.width = percent + "%";
                    
                    const buffer = await file.arrayBuffer();
                    // Store with relative path if available (webkitRelativePath)
                    const path = file.webkitRelativePath || file.name;
                    zipData[path] = new Uint8Array(buffer);
                    
                    // Yield to UI
                    await new Promise(r => setTimeout(r, 0));
                }

                if (typeof fflate !== 'undefined') {
                    const zipped = await new Promise((resolve, reject) => {
                        fflate.zip(zipData, (err, data) => {
                            if (err) reject(err);
                            else resolve(data);
                        });
                    });
                    
                    const zipFile = new File([zipped], `batch_${Date.now()}.zip`, { type: 'application/zip' });
                    addFileToQueue(zipFile);
                } else {
                    throw new Error("Zipping library not loaded");
                }
            } catch (err) {
                console.error("Zip Error:", err);
                window.showGlassModal({title: "Zip Error", text: err.message});
                // Fallback: Add files individually
                for (let file of files) addFileToQueue(file);
            } finally {
                isProcessing = false;
                uploadStatus.innerHTML = "";
                resetProgress();
            }
        } else {
            for (let file of files) {
                addFileToQueue(file);
            }
        }
        toggleUploadButton();
    }

    function addFileToQueue(file) {
        if (!selectedFiles.some(f => f.name === file.name)) {
            selectedFiles.push(file);
            fileProgress.set(file.name, 0);
            let li = document.createElement("li");
            li.className = "file-item";
            li.style.marginBottom = "5px";
            li.innerHTML = `
                <span style="flex-grow:1; text-align:left;">${file.name}</span>
                <button class="remove-btn danger" style="padding: 2px 8px; width: auto; font-size: 12px; margin-top:0;">X</button>
            `;
            fileList.appendChild(li);

            li.querySelector(".remove-btn").addEventListener("click", (e) => {
                e.stopPropagation(); 
                removeFile(file, li);
            });
        }
    }

    function removeFile(file, listItem) {
        selectedFiles = selectedFiles.filter(f => f.name !== file.name);
        fileProgress.delete(file.name);
        listItem.remove();
        if (uploadControllers.has(file.name)) {
            uploadControllers.get(file.name).abort();
            uploadControllers.delete(file.name);
        }
        if (selectedFiles.length === 0) cancelUpload();
        updateTotalProgress();
    }

    function toggleUploadButton() {
        uploadBtn.disabled = selectedFiles.length === 0;
    }

    uploadBtn.addEventListener("click", () => {
        selectedFiles.length === 0 ? fileInput.click() : startUpload();
    });

    function startUpload() {
        if (selectedFiles.length === 0) return;

        progressContainer.style.display = "block";
        progressBar.style.width = "0%";
        uploadStatus.textContent = "Uploading...";
        cancelBtn.style.display = "block";

        activeUploads = selectedFiles.length;
        selectedFiles.forEach(file => {
            fileProgress.set(file.name, 0);
            uploadFile(file);
        });
    }

    function uploadFile(file) {
        let formData = new FormData();
        formData.append("file", file);

        // Get Room ID from URL
        const urlParams = new URLSearchParams(window.location.search);
        const roomId = urlParams.get('room');
        const uploadUrl = roomId ? `/upload?room=${roomId}` : '/upload';

        let xhr = new XMLHttpRequest();
        uploadControllers.set(file.name, xhr);
        xhr.open("POST", uploadUrl, true);

        let lastLoaded = 0;
        let lastTime = Date.now();
        let lastSocketUpdate = 0;

        xhr.upload.onprogress = function (event) {
            if (event.lengthComputable) {
                const now = Date.now();
                const diffTime = now - lastTime;

                // Calculate Speed every 500ms to avoid UI flicker
                if (diffTime >= 500) {
                    const diffLoaded = event.loaded - lastLoaded;
                    const speedBytesPerMs = diffLoaded / diffTime;
                    const speedBytesPerSec = speedBytesPerMs * 1000;
                    
                    const speedText = formatSpeed(speedBytesPerSec);
                    const percent = (event.loaded / event.total) * 100;
                    
                    // Local UI Update
                    uploadStatus.innerHTML = `Uploading <b>${file.name}</b><br><span style="color:#00f260;">${speedText}</span> - ${Math.round(percent)}%`;
                    
                    fileProgress.set(file.name, event.loaded / event.total);
                    updateTotalProgress();

                    // Socket Emit (Relay to partner)
                    if (now - lastSocketUpdate > 500) {
                        if (window.socket) {
                            window.socket.emit('upload_progress', {
                                filename: file.name,
                                percent: Math.round(percent),
                                speed: speedText
                            });
                        }
                        lastSocketUpdate = now;
                    }

                    lastLoaded = event.loaded;
                    lastTime = now;
                }
            }
        };

        xhr.onloadstart = function () {
            progressContainer.style.display = "block";
            uploadStatus.textContent = "Starting upload...";
        };

        xhr.onload = function () {
            try {
                console.log(`[Debug] XHR Load: ${file.name}, Status: ${xhr.status}`);
                activeUploads--;
                uploadControllers.delete(file.name);
                // Ensure progress reflects completion even if total wasn't computable
                fileProgress.set(file.name, 1);
                updateTotalProgress();
    
                if (xhr.status === 200) {
                    // Successfully uploaded this file
                    console.log(`Successfully uploaded ${file.name}`);
                    
                    // Optimistic UI Update
                    if (window.addFileToList) {
                        try {
                            window.addFileToList(file.name);
                        } catch (uiErr) {
                            console.error("[Debug] UI Update Error:", uiErr);
                        }
                    }
                    
                    // Final socket update
                    if (window.socket) {
                        window.socket.emit('upload_progress', {
                            filename: file.name,
                            percent: 100,
                            speed: "Completed"
                        });
                    }
    
                    if (activeUploads === 0) {
                        // All files in the batch are done
                        console.log("[Debug] All uploads complete");
                        uploadStatus.textContent = "Upload complete!";
                        // --- REMOVED location.reload() ---
                        // Let SocketIO event handle UI update in index.html
                        // Optionally reset progress bar after a delay
                        resetProgress();
                        // Clear the selection after successful upload
                        selectedFiles = [];
                        fileList.innerHTML = ""; // Clear the upload list UI
                        toggleUploadButton();
                    }
                } else {
                    // Handle server-side upload failure for this file
                    uploadStatus.textContent = `Upload failed for ${file.name} (Status: ${xhr.status})`;
                    console.error(`[Debug] Server returned ${xhr.status} for ${file.name}`);
                    // Consider adding more specific error feedback if the server provides it
                    if (activeUploads === 0) {
                        // Reset progress if this was the last file and it failed
                        resetProgress();
                    }
                }
            } catch (e) {
                console.error("[Debug] Critical Error in onload:", e);
            }
        };

        xhr.onerror = function () {
            // Handle network errors etc.
            activeUploads--;
            uploadControllers.delete(file.name);
            updateTotalProgress(); // Update progress even on error
            uploadStatus.textContent = `Upload error for ${file.name}!`;
            console.error(`Upload error for ${file.name}`, xhr.statusText);
             if (activeUploads === 0) {
                 resetProgress();
             }
        };

        xhr.send(formData);
    }

    function formatSpeed(bytesPerSec) {
        if (bytesPerSec === 0) return "0 MB/s";
        const units = ["B/s", "KB/s", "MB/s", "GB/s"];
        const i = Math.floor(Math.log(bytesPerSec) / Math.log(1024));
        return (bytesPerSec / Math.pow(1024, i)).toFixed(1) + " " + units[i];
    }
    
    // --- Incoming Progress Handler (Receiver Side) ---
    // Automatically attach if socket exists
    if (window.socket) {
        console.log("Setting up progress listeners...");
        const incomingContainer = document.getElementById('incoming-container');
        const incomingFilename = document.getElementById('incoming-filename');
        const incomingSpeed = document.getElementById('incoming-speed');
        const incomingCancelBtn = document.getElementById('incoming-cancel-btn');

        window.socket.on('peer_upload_progress', (data) => {
            console.log("Received peer progress:", data);
            if (incomingContainer) {
                if (data.speed === "Completed") {
                    incomingContainer.style.display = 'none';
                } else {
                    incomingContainer.style.display = 'block';
                    incomingFilename.textContent = data.filename;
                    incomingSpeed.textContent = `${data.speed} (${data.percent}%)`;
                }
            }
        });

        window.socket.on('peer_upload_cancelled', () => {
            console.log("Peer cancelled upload");
            if (incomingContainer) {
                incomingContainer.style.display = 'none';
                incomingFilename.textContent = "";
                incomingSpeed.textContent = "";
            }
        });

        // Receiver clicks cancel
        if (incomingCancelBtn) {
            incomingCancelBtn.addEventListener('click', () => {
                window.socket.emit('request_cancel_upload');
                incomingContainer.style.display = 'none';
            });
        }
        
        // Sender hears that receiver cancelled
        window.socket.on('stop_upload_command', () => {
             cancelUpload(true); // true = forced by partner
        });
    }

    function cancelUpload(forcedByPartner = false) {
        if (uploadControllers.size === 0) return;

        // Notify partner (only if WE initiated the cancel)
        if (!forcedByPartner && window.socket) {
            window.socket.emit('upload_cancelled');
        }

        uploadControllers.forEach((xhr, fileName) => {
            if (xhr.readyState !== 4) {
                xhr.abort();
            }
        });

        uploadControllers.clear();
        selectedFiles = [];
        fileList.innerHTML = "";
        activeUploads = 0;

        resetProgress();
        
        if (forcedByPartner) {
             uploadStatus.textContent = "Partner refused transfer.";
        } else {
             uploadStatus.textContent = "Upload cancelled!";
        }
        
        // Clear status text after 3 seconds
        setTimeout(() => {
            if (uploadStatus.textContent.includes("cancelled") || uploadStatus.textContent.includes("refused")) {
                uploadStatus.textContent = "";
            }
        }, 3000);

        cancelBtn.style.display = "none";
        toggleUploadButton();
    }

    cancelBtn.addEventListener("click", cancelUpload);

    function updateTotalProgress() {
        let totalProgress = 0;
        if (selectedFiles.length > 0) {
            fileProgress.forEach(progress => {
                totalProgress += progress;
            });

            let percent = (totalProgress / selectedFiles.length) * 100;
            progressBar.style.width = percent + "%";
            updateProgressColor(percent);
        }
    }

    function updateProgressColor(percent) {
        let red = Math.max(255 - (percent * 2.55), 0);
        let green = Math.min(percent * 2.55, 255);
        let color = `rgb(${red}, ${green}, 0)`;
        progressBar.style.backgroundColor = color;
    }

    function resetProgress() {
        setTimeout(() => {
            progressBar.style.width = "0%";
            progressContainer.style.display = "none";
            cancelBtn.style.display = "none";
        }, 1000);
    }

    // Make deleteFile globally accessible
    window.deleteFile = function (filename) {
        if (!window.showConfirmModal) {
            // Fallback if modal not ready
            if (!confirm(`Delete "${filename}"?`)) return;
            performDelete(filename);
            return;
        }

        window.showConfirmModal(
            "Delete File", 
            `Are you sure you want to delete "${filename}"?`, 
            () => performDelete(filename)
        );
    };

    function performDelete(filename) {
        const urlParams = new URLSearchParams(window.location.search);
        const roomId = urlParams.get('room');
        const deleteUrl = roomId ? `/delete/${roomId}/${filename}` : `/delete/${filename}`;

        fetch(deleteUrl, { method: "DELETE" })
            .then(response => {
                if (!response.ok) {
                    return response.json().catch(() => {
                        throw new Error(`Server error: ${response.status}`);
                    }).then(errData => {
                        throw new Error(errData.error || `Server error: ${response.status}`);
                    });
                }
                return response.json();
            })
            .then(data => {
                if (data.success) {
                    console.log(`Successfully requested deletion of ${filename}`);
                } else {
                    console.error('Delete failed:', data.error);
                    window.showGlassModal({ title: "Error", text: `Failed to delete ${filename}: ${data.error}` });
                }
            })
            .catch(error => {
                console.error("Error during delete request:", error);
                window.showGlassModal({ title: "Error", text: `Error deleting file: ${error.message}` });
            });
    }
});

/* --- Global Glass Modal Implementation --- */
(function() {
    // 1. Inject Modal HTML if not present
    if (!document.getElementById('glass-modal')) {
        const modalHtml = `
            <div id="glass-modal" class="modal-overlay" style="display: none; align-items: center; justify-content: center;">
                <div class="modal" style="background: rgba(0, 0, 0, 0.85); backdrop-filter: blur(16px); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 16px; padding: 25px; width: 90%; max-width: 400px; color: white; text-align: center; box-shadow: 0 8px 32px 0 rgba(0, 0, 0, 0.37);">
                    <div id="gm-title" style="font-size: 1.2rem; font-weight: bold; margin-bottom: 15px; color: #fff;">Notice</div>
                    <div id="gm-text" style="font-size: 0.95rem; margin-bottom: 20px; opacity: 0.9; line-height: 1.5;">...</div>
                    
                    <input type="text" id="gm-input" style="display: none; width: 100%; padding: 10px; margin-bottom: 20px; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.2); border-radius: 8px; color: white; outline: none; box-sizing: border-box;">

                    <div class="modal-actions" style="display: flex; gap: 10px; justify-content: center;">
                        <button id="gm-btn-no" class="secondary" style="padding: 8px 20px;">Cancel</button>
                        <button id="gm-btn-yes" style="padding: 8px 20px;">OK</button>
                    </div>
                </div>
            </div>
        `;
        document.body.insertAdjacentHTML('beforeend', modalHtml);
    }

    const modalEl = document.getElementById('glass-modal');
    const titleEl = document.getElementById('gm-title');
    const textEl = document.getElementById('gm-text');
    const inputEl = document.getElementById('gm-input');
    const btnYes = document.getElementById('gm-btn-yes');
    const btnNo = document.getElementById('gm-btn-no');

    // Callback placeholders
    let currentYesCallback = null;
    let currentNoCallback = null;
    let currentIsPrompt = false;

    // Attach Static Listeners Once
    btnYes.onclick = () => {
        const val = inputEl.value;
        modalEl.style.display = 'none';
        if (currentYesCallback) currentYesCallback(currentIsPrompt ? val : true);
    };

    btnNo.onclick = () => {
        modalEl.style.display = 'none';
        if (currentNoCallback) currentNoCallback();
    };

    inputEl.onkeydown = (e) => {
        if (currentIsPrompt && e.key === 'Enter') btnYes.click();
    };

    // 2. Expose Global Function
    window.showGlassModal = function({ 
        title = "Notice", 
        text = "", 
        isPrompt = false, 
        value = "",
        yesText = "OK", 
        noText = "Cancel", 
        onYes = null, 
        onNo = null,
        showCancel = true
    }) {
        // Update State
        currentYesCallback = onYes;
        currentNoCallback = onNo;
        currentIsPrompt = isPrompt;

        // Update UI
        titleEl.textContent = title;
        textEl.textContent = text;
        btnYes.textContent = yesText;
        btnNo.textContent = noText;

        // Reset display
        modalEl.style.display = 'flex';
        btnNo.style.display = showCancel ? 'inline-block' : 'none';

        if (isPrompt) {
            inputEl.style.display = 'block';
            inputEl.value = value;
            setTimeout(() => inputEl.focus(), 100);
        } else {
            inputEl.style.display = 'none';
        }
    };
    
    // Legacy support wrapper
    window.showConfirmModal = function(title, text, onYes) {
        window.showGlassModal({
            title: title,
            text: text,
            yesText: "Confirm",
            onYes: onYes
        });
    }
})();
