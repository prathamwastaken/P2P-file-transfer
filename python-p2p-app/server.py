# c:\Users\admin\Desktop\peer to peer trasnfer app\server.py
import eventlet
eventlet.monkey_patch()
from flask import Flask, request, send_from_directory, jsonify, render_template
import os
import socket
import threading
import time
import shutil
import uuid


# <<< Import necessary SocketIO functions >>>
from flask_socketio import SocketIO, emit, join_room, leave_room, close_room
# <<< Import secure_filename at the top >>>
from werkzeug.utils import secure_filename

app = Flask(__name__, template_folder="templates", static_folder="static")
# <<< Add secret key for session management (good practice) >>>
app.config['SECRET_KEY'] = os.urandom(24)
# Near the top of your file
socketio = SocketIO(app, async_mode='eventlet')


UPLOAD_FOLDER = "uploads"
ALLOWED_EXTENSIONS = {"txt", "pdf", "png", "jpg", "jpeg", "gif", "mp4"}
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

# --- Store connected clients ---
# Structure: { sid: {'ip': client_ip, 'status': 'available'/'paired', 'paired_with': sid/None} }
connected_clients = {}

# --- UDP Broadcast (Optional - can be removed if relying solely on SocketIO) ---
# UDP_PORT = 5002
# BROADCAST_INTERVAL = 5 # Less frequent if keeping

# def broadcast_ip(): ... (Keep or remove this function and thread)
# broadcast_thread = threading.Thread(target=broadcast_ip, daemon=True)
# broadcast_thread.start()
# --- End Optional UDP ---

def get_local_ip():
    """Get the local IP address of the server."""
    # ... (keep existing function - it's well implemented) ...
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.settimeout(0.1) # Small timeout
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
    except Exception:
        try:
            ip = socket.gethostbyname(socket.gethostname())
        except socket.gaierror:
            ip = "127.0.0.1"
    return ip

def allowed_file(filename):
    """Check if the file has an allowed extension."""
    return "." in filename and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS

# --- Helper to get client list for broadcasting ---
def get_client_list_for_emit():
    """Prepares client data suitable for emitting (excluding sensitive details if any)."""
    client_list = []
    for sid, data in connected_clients.items():
        client_list.append({
            "sid": sid,
            "ip": data.get("ip", "Unknown"), # Send IP for display/identification
            "status": data.get("status", "available")
        })
    return client_list

# --- Flask Routes ---

@app.route("/")
def serve_scan():
    """Serve the device discovery page (scan.html)."""
    # <<< Pass client's IP to the template for self-identification >>>
    client_ip = request.remote_addr
    return render_template("scan.html", client_ip=client_ip)

@app.route("/index")
def serve_index():
    """Serve the file upload/download page (intended for after connection)."""
    # This page might need info about the connected peer later
    files = os.listdir(UPLOAD_FOLDER)
    server_ip = get_local_ip() # Server's IP might still be useful
    # <<< We need to pass the partner's SID or some identifier here >>>
    # This requires info passed during redirection or fetched via SocketIO
    partner_sid = request.args.get('partner_sid') # Example: Get from query param
    return render_template("index.html", files=files, server_ip=server_ip, partner_sid=partner_sid)

# --- API Routes for File Operations ---

@app.route("/files")
def list_files():
    """Return a list of available files as JSON."""
    # ... (keep existing function) ...
    try:
        files = os.listdir(UPLOAD_FOLDER)
        return jsonify({"files": files})
    except Exception as e:
        print(f"Error listing files: {e}")
        return jsonify({"success": False, "error": "Could not list files"}), 500


@app.route("/upload", methods=["POST"])
def upload_file():
    """Upload a file to the server."""
    # <<< Get target SID from form data if sending to specific peer >>>
    target_sid = request.form.get('target_sid') # Client needs to add this

    if "file" not in request.files:
        return jsonify({"success": False, "error": "No file part"}), 400
    # ... (rest of the existing upload logic is good) ...
    file = request.files["file"]
    if file.filename == "":
        return jsonify({"success": False, "error": "No selected file"}), 400

    filename = secure_filename(file.filename) # Use secure_filename imported at top

    if not allowed_file(filename):
        return jsonify({"success": False, "error": "File type not allowed"}), 400

    file_path = os.path.join(UPLOAD_FOLDER, filename)
    base, ext = os.path.splitext(filename)
    counter = 1
    while os.path.exists(file_path):
        file_path = os.path.join(UPLOAD_FOLDER, f"{base}_{counter}{ext}")
        counter += 1
        if counter > 1000:
             return jsonify({"success": False, "error": "Could not generate unique filename"}), 500

    try:
        saved_filename = os.path.basename(file_path)
        file.save(file_path)

        # <<< Notify specific peer OR all clients about the new file >>>
        if target_sid and target_sid in connected_clients:
             # Notify only the connected partner
             print(f"Notifying partner {target_sid} about upload {saved_filename}")
             socketio.emit("file_uploaded", {"filename": saved_filename}, room=target_sid)
        else:
             # Fallback: Notify everyone (or maybe just clients in 'index.html' state?)
             print(f"Broadcasting upload {saved_filename}")
             socketio.emit("file_uploaded", {"filename": saved_filename})

        return jsonify({"success": True, "message": "File uploaded successfully!", "filename": saved_filename})
    except Exception as e:
        print(f"Error saving file {filename}: {e}")
        if os.path.exists(file_path):
            try: os.remove(file_path)
            except OSError: pass
        return jsonify({"success": False, "error": "Failed to save file"}), 500


@app.route("/downloads/<path:filename>")
def download_file(filename):
    """Download a file from the server."""
    # ... (keep existing function - secure_filename usage is good) ...
    safe_filename = secure_filename(filename)
    if safe_filename != filename:
         return jsonify({"success": False, "error": "Invalid filename"}), 400
    file_path = os.path.join(UPLOAD_FOLDER, safe_filename)
    if not os.path.isfile(file_path):
        return jsonify({"success": False, "error": "File not found or is a directory"}), 404
    try:
        return send_from_directory(UPLOAD_FOLDER, safe_filename, as_attachment=True)
    except Exception as e:
        print(f"Error sending file {safe_filename}: {e}")
        return jsonify({"success": False, "error": "Could not send file"}), 500


@app.route("/delete/<path:filename>", methods=["DELETE"])
def delete_file(filename):
    """Delete a file from the server."""
    # <<< Get target SID if deleting should notify a specific peer >>>
    # target_sid = request.args.get('target_sid') # Example if passed in query

    safe_filename = secure_filename(filename)
    if safe_filename != filename:
         return jsonify({"success": False, "error": "Invalid filename"}), 400
    file_path = os.path.join(UPLOAD_FOLDER, safe_filename)

    if os.path.isfile(file_path):
        try:
            os.remove(file_path)
            # <<< Notify specific peer OR all clients about the deletion >>>
            # Similar logic as upload notification
            # if target_sid and target_sid in connected_clients:
            #    socketio.emit("file_deleted", {"filename": safe_filename}, room=target_sid)
            # else:
            socketio.emit("file_deleted", {"filename": safe_filename}) # Broadcast for now
            return jsonify({"success": True, "message": "File deleted successfully"})
        except Exception as e:
            print(f"Error deleting file {safe_filename}: {e}")
            return jsonify({"success": False, "error": "Could not delete file"}), 500
    else:
        return jsonify({"success": False, "error": "File not found"}), 404


# --- SocketIO Event Handlers ---

@socketio.on("connect")
def on_connect():
    """Handles a new client connection, registers them, and updates lists."""
    client_ip = request.remote_addr
    sid = request.sid
    print(f"Client connected: SID={sid}, IP={client_ip}")

    # Register the new client
    connected_clients[sid] = {"ip": client_ip, "status": "available", "paired_with": None}
    join_room(sid) # Join a room identified by their own SID

    # Send the current list of available clients to the newly connected client
    emit("update_device_list", get_client_list_for_emit(), room=sid)

    # Notify all *other* clients that a new client has joined
    emit("update_device_list", get_client_list_for_emit(), broadcast=True, include_self=False)

@socketio.on("disconnect")
def on_disconnect():
    """Handles client disconnection, unregisters, updates lists,
       and clears uploads if it was the last client."""
    sid = request.sid
    print(f"Client disconnected: SID={sid}")

    original_sid_to_remove = None
    was_connected = sid in connected_clients # Check if it was a known client

    if was_connected:
        client_info = connected_clients[sid]
        partner_sid = client_info.get("paired_with") # This would be the *new* SID if re-paired
        original_sid_to_remove = client_info.get("original_sid")

        # --- Unpairing logic based on *new* SIDs if re-paired ---
        if partner_sid and partner_sid in connected_clients:
            print(f"Disconnecting paired client {sid}. Notifying partner {partner_sid}.")
            connected_clients[partner_sid]["status"] = "available"
            connected_clients[partner_sid]["paired_with"] = None
            # Use the specific event for partner disconnection
            emit("peer_disconnected", {"sid": sid}, room=partner_sid) # Notify partner using their *new* SID
            print(f"Notified partner {partner_sid} of disconnection.")

        # --- Remove the client *before* checking the count ---
        del connected_clients[sid]

        # Notify all remaining clients about the updated list
        # Do this *before* clearing files if it's the last client
        emit("update_device_list", get_client_list_for_emit(), broadcast=True)

    # Clean up the original SID map (do this regardless of whether it was in connected_clients recently)
    if original_sid_to_remove and original_sid_to_remove in original_sid_map:
        print(f"Cleaning up original SID map for {original_sid_to_remove}")
        del original_sid_map[original_sid_to_remove]
    elif sid in original_sid_map.values(): # If disconnected before registering fully
         key_to_del = None
         for key, val in original_sid_map.items():
              if val == sid:
                   key_to_del = key
                   break
         if key_to_del:
              print(f"Cleaning up original SID map for original SID {key_to_del} (new SID {sid})")
              del original_sid_map[key_to_del]

    # <<< --- START: Clear Upload Folder if last client --- >>>
    # Check if the disconnected client was known AND if the client list is now empty
    if was_connected and not connected_clients:
        print(f"Last client {sid} disconnected. Clearing upload folder: {UPLOAD_FOLDER}")
        try:
            for filename in os.listdir(UPLOAD_FOLDER):
                file_path = os.path.join(UPLOAD_FOLDER, filename)
                try:
                    if os.path.isfile(file_path) or os.path.islink(file_path):
                        os.unlink(file_path) # More specific than os.remove
                    elif os.path.isdir(file_path):
                        shutil.rmtree(file_path) # Remove directories if any exist
                except Exception as e:
                    print(f"Failed to delete {file_path}. Reason: {e}")
            print("Upload folder cleared as it's now empty.")
        except Exception as e:
            print(f"Error clearing upload folder: {e}")
    elif not connected_clients:
         print("Server is empty, but the disconnecting client wasn't tracked. Not clearing files.")
    else:
        print(f"Client {sid} disconnected. {len(connected_clients)} client(s) remaining. Files not cleared.")
    # <<< --- END: Clear Upload Folder if last client --- >>>

# <<< Renamed for clarity, added target_sid >>>
@socketio.on("request_connection") # Client will emit this
def handle_connection_request(data):
    """Handles a connection request from one client to another."""
    requester_sid = request.sid
    target_sid = data.get("target_sid") # Client sends the SID of the target

    if not target_sid or target_sid not in connected_clients:
        print(f"Request from {requester_sid} to invalid target {target_sid}")
        emit("connection_error", {"message": "Target device not found or invalid."}, room=requester_sid)
        return

    requester_info = connected_clients.get(requester_sid)
    target_info = connected_clients.get(target_sid)

    # Check if requester or target is already paired
    if requester_info.get("status") == "paired":
        emit("connection_error", {"message": "You are already in a connection."}, room=requester_sid)
        return
    if target_info.get("status") == "paired":
        emit("connection_error", {"message": "Target device is busy."}, room=requester_sid)
        return
    if requester_sid == target_sid:
         emit("connection_error", {"message": "Cannot connect to yourself."}, room=requester_sid)
         return

    print(f"Connection request from {requester_info['ip']} ({requester_sid}) to target SID: {target_sid}")

    # Send request *only* to the target client
    emit("connection_requested",
         {"requester_ip": requester_info["ip"], "requester_sid": requester_sid},
         room=target_sid) # Target the specific client

@socketio.on("accept_connection")
def handle_accept_connection(data):
    """Handles acceptance, pairs clients, notifies, updates lists."""
    accepter_sid = request.sid
    requester_sid = data.get("requester_sid")

    # Validate SIDs and availability again (important!)
    if not requester_sid or requester_sid not in connected_clients or accepter_sid not in connected_clients:
        print(f"Acceptance error: Invalid SIDs {requester_sid} / {accepter_sid}")
        # Notify accepter maybe?
        return

    requester_info = connected_clients[requester_sid]
    accepter_info = connected_clients[accepter_sid]

    if requester_info["status"] != "available" or accepter_info["status"] != "available":
        print(f"Acceptance error: {requester_sid} or {accepter_sid} no longer available.")
        # Notify both parties maybe?
        emit("connection_error", {"message": "Connection cancelled: One device became unavailable."}, room=requester_sid)
        emit("connection_error", {"message": "Connection cancelled: One device became unavailable."}, room=accepter_sid)
        return

    # --- Pair the clients ---
    requester_info["status"] = "paired"
    requester_info["paired_with"] = accepter_sid
    accepter_info["status"] = "paired"
    accepter_info["paired_with"] = requester_sid

    accepter_ip = accepter_info["ip"]
    print(f"Connection accepted by {accepter_ip} ({accepter_sid}) for requester {requester_sid}")
    print(f"DEBUG: Requester {requester_sid} status: {requester_info['status']}") # Optional debug
    print(f"DEBUG: Accepter {accepter_sid} status: {accepter_info['status']}") # Optional debug

    # Optional: Create a dedicated room for peer-to-peer messaging
    # room_name = f"peer_{requester_sid}_{accepter_sid}"
    # join_room(room_name, sid=requester_sid)
    # join_room(room_name, sid=accepter_sid)
    # print(f"Created private room '{room_name}'")

    # Notify the *original requester* that connection is accepted
    emit("connection_accepted",
         {"accepter_ip": accepter_ip, "accepter_sid": accepter_sid}, # Send accepter details
         room=requester_sid)

    # Notify the *accepter* that they are now connected (optional, good feedback)
    emit("connection_established",
         {"partner_ip": requester_info["ip"], "partner_sid": requester_sid}, # Send requester details
         room=accepter_sid)

    # Broadcast the updated client list to everyone
    emit("update_device_list", get_client_list_for_emit(), broadcast=True)


@socketio.on("reject_connection")
def handle_reject_connection(data):
    """Handles rejection, notifies requester."""
    rejecter_sid = request.sid
    requester_sid = data.get("requester_sid")

    if not requester_sid or requester_sid not in connected_clients:
        print(f"Rejection error: Invalid requester SID {requester_sid}")
        return

    rejecter_ip = connected_clients.get(rejecter_sid, {}).get("ip", "Unknown")
    print(f"Connection rejected by {rejecter_ip} ({rejecter_sid}) for requester {requester_sid}")

    # Notify the original requester
    emit("connection_rejected",
         {"rejecter_ip": rejecter_ip, "rejecter_sid": rejecter_sid},
         room=requester_sid)

# <<< Add handler for explicit list request >>>
@socketio.on("request_device_list")
def handle_request_device_list():
    """Sends the current device list to the requesting client."""
    emit("update_device_list", get_client_list_for_emit(), room=request.sid)

# c:\Users\admin\Desktop\peer to peer trasnfer app\server.py
# ... (keep existing imports and setup) ...

# --- SocketIO Event Handlers ---

# ... (keep existing handlers: connect, disconnect, request_connection, etc.) ...

# <<< Add this new handler >>>
@socketio.on("disconnect_peer")
def handle_disconnect_peer():
    """Handles a request from a client to disconnect from its paired peer
       AND clears the upload folder for that session.""" # <<< Updated docstring
    sid = request.sid
    print(f"Received disconnect_peer request from SID: {sid}")

    # ... (keep the PRE-DISCONNECT STATE CHECK if you like) ...

    if sid in connected_clients:
        client_info = connected_clients[sid]
        partner_sid = client_info.get("paired_with")

        if client_info.get("status") == "paired" and partner_sid and partner_sid in connected_clients:
            partner_info = connected_clients[partner_sid]

            # --- Unpair the clients ---
            client_info["status"] = "available"
            client_info["paired_with"] = None
            partner_info["status"] = "available"
            partner_info["paired_with"] = None

            print(f"Unpaired {sid} and {partner_sid}.")

            # Notify the partner that the connection was terminated
            print(f"-----> Emitting 'peer_disconnected' to partner SID: {partner_sid}")
            emit("peer_disconnected", {"sid": sid}, room=partner_sid)
            print(f"Notified partner {partner_sid} about disconnection initiated by {sid}.")

            # Optional: Notify the initiator that disconnection was successful
            emit("disconnection_successful", room=sid)

            # <<< --- START: Clear Upload Folder on Peer Disconnect --- >>>
            print(f"Pair {sid} <-> {partner_sid} disconnected. Clearing upload folder: {UPLOAD_FOLDER}")
            try:
                # Ensure the upload folder exists
                if os.path.isdir(UPLOAD_FOLDER):
                    for filename in os.listdir(UPLOAD_FOLDER):
                        file_path = os.path.join(UPLOAD_FOLDER, filename)
                        try:
                            if os.path.isfile(file_path) or os.path.islink(file_path):
                                os.unlink(file_path)
                            elif os.path.isdir(file_path):
                                shutil.rmtree(file_path)
                        except Exception as e:
                            print(f"Failed to delete {file_path}. Reason: {e}")
                    print("Upload folder cleared following peer disconnect.")
                else:
                     print(f"Upload folder {UPLOAD_FOLDER} not found, cannot clear.")
            except Exception as e:
                print(f"Error clearing upload folder: {e}")
            # <<< --- END: Clear Upload Folder on Peer Disconnect --- >>>

            # Broadcast the updated client list to everyone AFTER clearing
            emit("update_device_list", get_client_list_for_emit(), broadcast=True)

        elif client_info.get("status") == "available":
             print(f"Client {sid} requested disconnect_peer but was already available.")
             emit("error_message", {"message": "You are not currently paired."}, room=sid)
        else:
             print(f"Client {sid} requested disconnect_peer but state was inconsistent.")
             # Maybe reset status just in case?
             client_info["status"] = "available"
             client_info["paired_with"] = None
             emit("update_device_list", get_client_list_for_emit(), broadcast=True)


    else:
        print(f"Received disconnect_peer from unknown SID: {sid}")
        
    # --- server.py ---

# ... (other handlers: connect, disconnect, request_connection, accept_connection, etc.) ...

# <<< Add this handler >>>
@socketio.on("register_index_connection")
def handle_register_index(data):
    """Attempts to re-link the pairing state when a client connects on index.html."""
    new_sid = request.sid
    original_partner_sid = data.get("original_partner_sid") # SID of the partner from scan.html

    if not original_partner_sid:
        print(f"Register index error: Missing original_partner_sid from {new_sid}")
        return

    if new_sid not in connected_clients:
        print(f"Register index error: SID {new_sid} not in connected_clients.")
        return # Should not happen

    print(f"Received register_index from new SID {new_sid}, original partner was {original_partner_sid}")

    # Store the expectation
    connected_clients[new_sid]['expects_original_partner'] = original_partner_sid

    # --- Attempt to find the partner's *new* SID ---
    partner_new_sid = None
    partner_info = None
    # Check if any other connected client was expecting *this* client's original partner SID
    # This requires knowing the original SID of the current client, which we don't have directly.

    # --- Simpler approach: Check if the *other* client is already registered and expecting *us* ---
    # We need to find the client whose *original* SID was `original_partner_sid`.
    # This is still tricky without storing original SIDs.

    # --- Revised Simpler Logic: ---
    # Iterate through clients. If another client `p_sid` has `expects_original_partner` set
    # to *our* original SID (which we don't have easily), OR if their *original* SID
    # (if we stored it) matches `original_partner_sid`, then we found the partner.

    # --- Let's try this: ---
    # Find the partner based on who *they* expect.
    found_partner_new_sid = None
    for potential_partner_sid, info in connected_clients.items():
        if potential_partner_sid == new_sid: continue # Skip self

        # Does this potential partner expect someone whose original SID matches the one *we* expect?
        # This assumes symmetry but might work if both register quickly.
        partner_expects_us_original = info.get('expects_original_partner')

        # We need the original SID of the client who just connected (new_sid).
        # Let's pass it from the client for this purpose. Modify client JS later.
        my_original_sid = data.get("my_original_sid")

        if partner_expects_us_original == my_original_sid:
            # Found the partner! Their current SID is potential_partner_sid
            found_partner_new_sid = potential_partner_sid
            partner_info = info
            print(f"Found partner match: {new_sid} (orig: {my_original_sid}) <-> {found_partner_new_sid} (orig: {original_partner_sid})")
            break

    if found_partner_new_sid and partner_info:
        # Both clients have registered on index.html, re-establish the pair state.
        print(f"Re-establishing pair between {new_sid} and {found_partner_new_sid}")
        connected_clients[new_sid]['status'] = 'paired'
        connected_clients[new_sid]['paired_with'] = found_partner_new_sid
        partner_info['status'] = 'paired'
        partner_info['paired_with'] = new_sid

        # Clean up temporary expectation fields
        if 'expects_original_partner' in connected_clients[new_sid]:
            del connected_clients[new_sid]['expects_original_partner']
        if 'expects_original_partner' in partner_info:
            del partner_info['expects_original_partner']

        # Notify both clients that the connection is fully re-established
        emit("pairing_reestablished", {"partner_sid": found_partner_new_sid}, room=new_sid)
        emit("pairing_reestablished", {"partner_sid": new_sid}, room=found_partner_new_sid)

        # Log final state
        print(f"--- Re-paired State ---")
        print(f"--- Client 1 ({new_sid}): {connected_clients.get(new_sid)}")
        print(f"--- Client 2 ({found_partner_new_sid}): {connected_clients.get(found_partner_new_sid)}")
        print(f"-----------------------")
    else:
        print(f"Partner for {new_sid} not fully registered yet. Waiting...")


# Modify on_connect to store original SID if passed (needs client change)
# This is getting complex. Let's simplify the state passed.

# --- Alternative handle_register_index ---
# Store the original SID -> new SID mapping when index connects
original_sid_map = {} # Add this globally near connected_clients

@socketio.on("register_index_connection")
def handle_register_index(data):
    """Stores mapping and attempts to re-link pairing."""
    new_sid = request.sid
    my_original_sid = data.get("my_original_sid")
    original_partner_sid = data.get("original_partner_sid")

    if not my_original_sid or not original_partner_sid:
        print(f"Register index error: Missing original SIDs from {new_sid}")
        return

    if new_sid not in connected_clients: return # Should not happen

    print(f"Received register_index from new SID {new_sid} (Original: {my_original_sid}), Original partner: {original_partner_sid}")

    # Store the mapping
    original_sid_map[my_original_sid] = new_sid
    connected_clients[new_sid]['original_sid'] = my_original_sid # Store for lookup

    # Find the partner's *new* SID using the map
    partner_new_sid = original_sid_map.get(original_partner_sid)

    if partner_new_sid and partner_new_sid in connected_clients:
        # Partner has also registered on index.html! Re-establish pair.
        partner_info = connected_clients[partner_new_sid]
        print(f"Re-establishing pair between {new_sid} and {partner_new_sid}")

        connected_clients[new_sid]['status'] = 'paired'
        connected_clients[new_sid]['paired_with'] = partner_new_sid
        partner_info['status'] = 'paired'
        partner_info['paired_with'] = new_sid

        # Notify both
        emit("pairing_reestablished", {"partner_sid": partner_new_sid}, room=new_sid)
        emit("pairing_reestablished", {"partner_sid": new_sid}, room=partner_new_sid)

        # Log final state
        print(f"--- Re-paired State ---")
        print(f"--- Client 1 ({new_sid}): {connected_clients.get(new_sid)}")
        print(f"--- Client 2 ({partner_new_sid}): {connected_clients.get(partner_new_sid)}")
        print(f"-----------------------")
    else:
        print(f"Partner (Original: {original_partner_sid}) not registered on index yet. Waiting...")

# Modify on_disconnect to clean up original_sid_map
@socketio.on("disconnect")
def on_disconnect():
    """Handles client disconnection, unregisters, updates lists, cleans up map."""
    sid = request.sid
    print(f"Client disconnected: SID={sid}")

    original_sid_to_remove = None
    was_connected = sid in connected_clients # Check if it was a known client

    if was_connected:
        client_info = connected_clients[sid]
        partner_sid = client_info.get("paired_with") # This would be the *new* SID if re-paired
        original_sid_to_remove = client_info.get("original_sid")

        # --- Unpairing logic (might still be needed if disconnect happens abruptly) ---
        if partner_sid and partner_sid in connected_clients:
            print(f"Disconnecting paired client {sid}. Notifying partner {partner_sid}.")
            connected_clients[partner_sid]["status"] = "available"
            connected_clients[partner_sid]["paired_with"] = None
            emit("peer_disconnected", {"sid": sid}, room=partner_sid)
            print(f"Notified partner {partner_sid} of disconnection.")

        del connected_clients[sid]
        emit("update_device_list", get_client_list_for_emit(), broadcast=True)

    # Clean up the original SID map
    if original_sid_to_remove and original_sid_to_remove in original_sid_map:
        print(f"Cleaning up original SID map for {original_sid_to_remove}")
        del original_sid_map[original_sid_to_remove]
    elif sid in original_sid_map.values():
         key_to_del = None
         for key, val in original_sid_map.items():
              if val == sid:
                   key_to_del = key
                   break
         if key_to_del:
              print(f"Cleaning up original SID map for original SID {key_to_del} (new SID {sid})")
              del original_sid_map[key_to_del]

    # <<< --- REMOVED/COMMENTED OUT: Clear Upload Folder logic --- >>>
    # if was_connected and not connected_clients:
    #     print(f"Last client {sid} disconnected. Clearing upload folder: {UPLOAD_FOLDER}")
    #     # ... (deletion code removed) ...
    # elif not connected_clients:
    #      print("Server is empty, but the disconnecting client wasn't tracked. Not clearing files.")
    # else:
    #     # This message might still be useful for debugging general disconnects
    #     print(f"Client {sid} disconnected. {len(connected_clients)} client(s) remaining.")
    # <<< --- END REMOVED/COMMENTED OUT --- >>>


# ... (rest of the file) ...




# ... (keep rest of the file: request_device_list, __main__ block) ...



# --- Main Execution ---
if __name__ == "__main__":
    local_ip = get_local_ip()
    print(f"Server starting on http://{local_ip}:5001")
    print("Connect other devices on the same network to this address.")
    # Use socketio.run()
    socketio.run(app, host="0.0.0.0", port=5001, debug=False, use_reloader=False) # use_reloader=False recommended with threads/SocketIO

