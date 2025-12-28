document.addEventListener("DOMContentLoaded", function () {
    let selectedFiles = [];
    const uploadControllers = new Map();
    let activeUploads = 0;
    let fileProgress = new Map();

    const dropArea = document.getElementById("drop-area");
    const fileInput = document.getElementById("file-input");
    const uploadBtn = document.getElementById("upload-btn");
    const cancelBtn = document.getElementById("cancel-btn");
    const fileList = document.getElementById("file-list");
    const progressBar = document.getElementById("progress-bar");
    const progressContainer = document.getElementById("progress-container");
    const uploadStatus = document.getElementById("upload-status");

    progressContainer.style.display = "none";
    cancelBtn.style.display = "none";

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

    function handleFiles(files) {
        for (let file of files) {
            if (!selectedFiles.some(f => f.name === file.name)) {
                selectedFiles.push(file);
                fileProgress.set(file.name, 0);
                let li = document.createElement("li");
                li.innerHTML = `${file.name} <button class="remove-btn">X</button>`;
                fileList.appendChild(li);

                li.querySelector(".remove-btn").addEventListener("click", () => {
                    removeFile(file, li);
                });
            }
        }
        toggleUploadButton();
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

        let xhr = new XMLHttpRequest();
        uploadControllers.set(file.name, xhr);
        xhr.open("POST", "/upload", true);

        xhr.upload.onprogress = function (event) {
            if (event.lengthComputable) {
                fileProgress.set(file.name, event.loaded / event.total);
                updateTotalProgress();
            }
        };

        xhr.onloadstart = function () {
            progressContainer.style.display = "block";
            uploadStatus.textContent = "Uploading...";
        };

        xhr.onload = function () {
            activeUploads--;
            uploadControllers.delete(file.name);
            // Ensure progress reflects completion even if total wasn't computable
            fileProgress.set(file.name, 1);
            updateTotalProgress();

            if (xhr.status === 200) {
                // Successfully uploaded this file
                console.log(`Successfully uploaded ${file.name}`);
                if (activeUploads === 0) {
                    // All files in the batch are done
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
                // Consider adding more specific error feedback if the server provides it
                if (activeUploads === 0) {
                    // Reset progress if this was the last file and it failed
                    resetProgress();
                }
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

    function cancelUpload() {
        if (uploadControllers.size === 0) return;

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
        uploadStatus.textContent = "Upload cancelled!";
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
        if (!confirm(`Are you sure you want to delete "${filename}"?`)) return;

        fetch(`/delete/${filename}`, { method: "DELETE" })
            .then(response => {
                // Check if response is ok (status in the range 200-299)
                if (!response.ok) {
                    // Try to parse error message from server if available
                    return response.json().catch(() => {
                        // If parsing fails, throw a generic error
                        throw new Error(`Server error: ${response.status} ${response.statusText}`);
                    }).then(errData => {
                        // Throw error with message from server JSON
                        throw new Error(errData.error || `Server error: ${response.status}`);
                    });
                }
                return response.json(); // Parse success response
            })
            .then(data => {
                if (data.success) {
                    console.log(`Successfully requested deletion of ${filename}`);
                    // --- REMOVED location.reload() ---
                    // Let SocketIO event handle UI update in index.html
                    // Optionally show a temporary success message
                    // alert("File deletion requested successfully!"); // Alert might be annoying
                } else {
                    // This case might not be reached if !response.ok throws first
                    console.error('Delete failed:', data.error);
                    alert(`Failed to delete ${filename}: ${data.error || 'Unknown server error'}`);
                }
            })
            .catch(error => {
                console.error("Error during delete request:", error);
                // Display error message from the caught error
                alert(`Error deleting file: ${error.message}`);
            });
    };
});
