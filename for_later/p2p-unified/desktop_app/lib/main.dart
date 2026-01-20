import 'dart:io';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:bitsdojo_window/bitsdojo_window.dart';
import 'package:flutter_acrylic/flutter_acrylic.dart';
import 'package:file_picker/file_picker.dart';
import 'package:path/path.dart' as p;
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import 'server/p2p_manager.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Window.initialize();
  await Window.setEffect(
    effect: WindowEffect.mica,
    dark: true,
  );
  
  runApp(const MyApp());

  doWhenWindowReady(() {
    const initialSize = Size(900, 650);
    appWindow.minSize = const Size(600, 450);
    appWindow.size = initialSize;
    appWindow.alignment = Alignment.center;
    appWindow.show();
  });
}

class MyApp extends StatelessWidget {
  const MyApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        brightness: Brightness.dark,
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: Colors.cyanAccent,
          brightness: Brightness.dark,
        ),
        scaffoldBackgroundColor: Colors.transparent,
      ),
      home: const GlassShell(),
    );
  }
}

class GlassShell extends StatefulWidget {
  const GlassShell({super.key});

  @override
  State<GlassShell> createState() => _GlassShellState();
}

class _GlassShellState extends State<GlassShell> with SingleTickerProviderStateMixin {
  late TabController _tabController;
  final P2PManager _p2pManager = P2PManager();
  
  // Sender State
  bool _isServerRunning = false;
  List<File> _files = [];

  // Receiver State
  final TextEditingController _ipController = TextEditingController();
  List<dynamic> _remoteFiles = [];
  bool _isConnecting = false;
  Map<String, double> _downloadProgress = {};

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 2, vsync: this);
    _startP2P();
  }

  Future<void> _startP2P() async {
    await _p2pManager.startServer();
    setState(() {
      _isServerRunning = true;
    });
  }

  // --- SENDER LOGIC ---
  Future<void> _pickFiles() async {
    FilePickerResult? result = await FilePicker.platform.pickFiles(allowMultiple: true);
    if (result != null) {
      List<File> newFiles = result.paths.map((path) => File(path!)).toList();
      setState(() {
        for (var file in newFiles) {
          _p2pManager.addFile(file);
        }
        _files = _p2pManager.sharedFiles;
      });
    }
  }

  // --- RECEIVER LOGIC ---
  Future<void> _connectToPeer() async {
    final ip = _ipController.text.trim();
    if (ip.isEmpty) return;

    setState(() => _isConnecting = true);
    try {
      final response = await http.get(Uri.parse('http://$ip/list')).timeout(const Duration(seconds: 5));
      if (response.statusCode == 200) {
        setState(() {
          _remoteFiles = jsonDecode(response.body);
        });
      }
    } catch (e) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text("Failed to connect: $e")));
    } finally {
      setState(() => _isConnecting = false);
    }
  }

  Future<void> _downloadFile(String name, int size) async {
    final ip = _ipController.text.trim();
    // FIX: Use Query Parameter
    final url = 'http://$ip/download?file=${Uri.encodeComponent(name)}';
    
    print("Attempting to download from: $url"); // DEBUG LOG
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text("Starting download for $name...")));

    try {
      final request = http.Request('GET', Uri.parse(url));
      final response = await http.Client().send(request);

      if (response.statusCode == 200) {
        final directory = await getDownloadsDirectory();
        if (directory == null) {
          throw Exception("Downloads directory not found on this OS");
        }
        
        final savePath = p.join(directory.path, name);
        print("Saving to: $savePath"); // DEBUG LOG
        
        final file = File(savePath);
        final sink = file.openWrite();

        int downloaded = 0;
        int lastUpdate = 0; // Timestamp of last UI update

        await response.stream.listen((chunk) {
          sink.add(chunk);
          downloaded += chunk.length;
          
          // Throttle UI updates: Only update every 100ms
          final now = DateTime.now().millisecondsSinceEpoch;
          if (now - lastUpdate > 100) {
            lastUpdate = now;
            setState(() {
              _downloadProgress[name] = downloaded / size;
            });
          }
        }).asFuture();

        await sink.close();
        print("Download complete!"); // DEBUG LOG
        setState(() => _downloadProgress[name] = 1.0);
        
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text("Saved to: $savePath")));
        }
      } else {
        print("Server error: ${response.statusCode}");
        throw Exception("Server returned ${response.statusCode}");
      }
    } catch (e, stack) {
      print("Download Error: $e");
      print(stack);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text("Error: $e")));
      }
    }
  }

  @override
  void dispose() {
    _p2pManager.stopServer();
    _tabController.dispose();
    _ipController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: WindowBorder(
        color: Colors.transparent,
        width: 0,
        child: Column(
          children: [
            const CustomTitleBar(),
            // Tab Bar
            TabBar(
              controller: _tabController,
              tabs: const [
                Tab(icon: Icon(Icons.send), text: "Send"),
                Tab(icon: Icon(Icons.download), text: "Receive"),
              ],
              indicatorColor: Colors.cyanAccent,
              dividerColor: Colors.transparent,
            ),
            Expanded(
              child: TabBarView(
                controller: _tabController,
                children: [
                  _buildSendTab(),
                  _buildReceiveTab(),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildSendTab() {
    return Padding(
      padding: const EdgeInsets.all(20.0),
      child: Row(
        children: [
          Expanded(
            flex: 4,
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                _buildGlassCard(
                  child: Column(
                    children: [
                      const Icon(Icons.wifi_tethering, size: 48, color: Colors.cyanAccent),
                      const SizedBox(height: 10),
                      Text(
                        _isServerRunning ? "Server Active" : "Starting...",
                        style: const TextStyle(fontWeight: FontWeight.bold),
                      ),
                      if (_isServerRunning)
                        Padding(
                          padding: const EdgeInsets.only(top: 8.0),
                          child: Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              SelectableText(
                                "${_p2pManager.localIp}:${_p2pManager.port}",
                                style: TextStyle(color: Colors.white.withOpacity(0.7), fontFamily: 'monospace'),
                              ),
                              const SizedBox(width: 8),
                              IconButton(
                                icon: const Icon(Icons.copy, size: 16, color: Colors.cyanAccent),
                                onPressed: () {
                                  Clipboard.setData(ClipboardData(text: "${_p2pManager.localIp}:${_p2pManager.port}"));
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    const SnackBar(content: Text("IP copied to clipboard!"), duration: Duration(seconds: 1)),
                                  );
                                },
                                tooltip: "Copy IP",
                                padding: EdgeInsets.zero,
                                constraints: const BoxConstraints(),
                              ),
                            ],
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(height: 20),
                ElevatedButton.icon(
                  onPressed: _pickFiles,
                  icon: const Icon(Icons.add),
                  label: const Text("Pick Files"),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: Colors.cyanAccent.withOpacity(0.1),
                    foregroundColor: Colors.cyanAccent,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 20),
          Expanded(
            flex: 6,
            child: _buildGlassCard(
              child: _files.isEmpty
                  ? const Center(child: Text("No files shared", style: TextStyle(color: Colors.white24)))
                  : ListView.builder(
                      itemCount: _files.length,
                      itemBuilder: (context, i) => ListTile(
                        title: Text(p.basename(_files[i].path)),
                        subtitle: Text(_formatBytes(_files[i].lengthSync())),
                        leading: const Icon(Icons.insert_drive_file),
                      ),
                    ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildReceiveTab() {
    return Padding(
      padding: const EdgeInsets.all(20.0),
      child: Column(
        children: [
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _ipController,
                  decoration: const InputDecoration(
                    hintText: "Enter Peer IP (e.g. 192.168.0.10:54627)",
                    border: OutlineInputBorder(),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              ElevatedButton(
                onPressed: _isConnecting ? null : _connectToPeer,
                child: _isConnecting ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : const Text("Connect"),
              ),
            ],
          ),
          const SizedBox(height: 20),
          Expanded(
            child: _buildGlassCard(
              child: _remoteFiles.isEmpty
                ? const Center(child: Text("Not connected to any peer", style: TextStyle(color: Colors.white24)))
                : ListView.builder(
                    itemCount: _remoteFiles.length,
                    itemBuilder: (context, i) {
                      final file = _remoteFiles[i];
                      final name = file['name'];
                      final size = file['size'];
                      final progress = _downloadProgress[name];

                      return ListTile(
                        title: Text(name),
                        subtitle: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(_formatBytes(size)),
                            if (progress != null && progress < 1.0)
                              LinearProgressIndicator(value: progress, color: Colors.cyanAccent),
                          ],
                        ),
                        trailing: progress == 1.0 
                          ? const Icon(Icons.check_circle, color: Colors.greenAccent)
                          : IconButton(icon: const Icon(Icons.download), onPressed: () => _downloadFile(name, size)),
                      );
                    },
                  ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildGlassCard({required Widget child}) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: Colors.black.withOpacity(0.2),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: Colors.white.withOpacity(0.1)),
      ),
      child: child,
    );
  }

  String _formatBytes(int bytes, [int decimals = 1]) {
    if (bytes <= 0) return "0 B";
    const suffixes = ["B", "KB", "MB", "GB"];
    var i = (bytes.bitLength - 1) ~/ 10;
    return "${(bytes / (1 << (i * 10))).toStringAsFixed(decimals)} ${suffixes[i]}";
  }
}

class CustomTitleBar extends StatelessWidget {
  const CustomTitleBar({super.key});
  @override
  Widget build(BuildContext context) {
    return WindowTitleBarBox(child: Row(children: [Expanded(child: MoveWindow()), const WindowButtons()]));
  }
}

class WindowButtons extends StatelessWidget {
  const WindowButtons({super.key});
  @override
  Widget build(BuildContext context) {
    final colors = WindowButtonColors(iconNormal: const Color(0xFFC0C0C0), mouseOver: const Color(0xFFF6A00C));
    return Row(children: [MinimizeWindowButton(colors: colors), MaximizeWindowButton(colors: colors), CloseWindowButton(colors: WindowButtonColors(mouseOver: const Color(0xFFD32F2F), iconNormal: const Color(0xFFC0C0C0)))]);
  }
}