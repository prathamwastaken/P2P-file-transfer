import 'dart:io';
import 'package:shelf/shelf.dart';
import 'package:shelf/shelf_io.dart' as shelf_io;
import 'package:shelf_router/shelf_router.dart';
import 'package:shelf_static/shelf_static.dart';
import 'package:network_info_plus/network_info_plus.dart';
import 'package:path/path.dart' as p;

class P2PManager {
  HttpServer? _server;
  final List<File> _sharedFiles = [];
  String? _localIp;
  int _port = 0;

  List<File> get sharedFiles => List.unmodifiable(_sharedFiles);
  String? get localIp => _localIp;
  int get port => _port;
  bool get isRunning => _server != null;

  // --- 1. Start the Local Server ---
  Future<void> startServer() async {
    if (_server != null) return;

    // Get Local IP
    final info = NetworkInfo();
    _localIp = await info.getWifiIP();
    // Fallback for wired connection or if wifi returns null
    if (_localIp == null) {
      try {
         final interfaces = await NetworkInterface.list(type: InternetAddressType.IPv4);
         if (interfaces.isNotEmpty) {
           _localIp = interfaces.first.addresses.first.address;
         }
      } catch (e) {
        print("Error getting IP: $e");
      }
    }
    
    _localIp ??= "127.0.0.1";

    // Define Routes
    final router = Router();

    // Route: / (Health Check)
    router.get('/', (Request request) {
      return Response.ok('P2P Server Running on $_localIp');
    });

    // Route: /list (JSON list of files)
    router.get('/list', (Request request) {
      final fileList = _sharedFiles.map((f) {
        final name = p.basename(f.path);
        final size = f.lengthSync();
        // USE QUERY PARAM: /download?file=...
        return '{"name": "$name", "size": $size, "url": "/download?file=${Uri.encodeComponent(name)}"}';
      }).toList();
      return Response.ok('[${fileList.join(",")}]', headers: {'content-type': 'application/json'});
    });

    // Route: /download (Query Param)
    router.get('/download', (Request request) {
      final name = request.url.queryParameters['file'];
      print("DEBUG: Request for file: $name");
      
      if (name == null) return Response.notFound('Missing file param');

      final file = _sharedFiles.firstWhere(
        (f) => p.basename(f.path) == name, 
        orElse: () => File(''),
      );

      if (!file.existsSync()) {
        print("DEBUG: File not found on disk: $name");
        return Response.notFound('File not found');
      }

      // MANUAL STREAM RESPONSE (Replaces shelf_static)
      final stat = file.statSync();
      return Response.ok(
        file.openRead(),
        headers: {
          HttpHeaders.contentLengthHeader: stat.size.toString(),
          HttpHeaders.contentTypeHeader: 'application/octet-stream', // Generic binary
          'Content-Disposition': 'attachment; filename="${p.basename(file.path)}"',
        },
      );
    });

    // Start Server on random port (0 lets OS pick)
    // We bind to '0.0.0.0' to be accessible by others on the LAN
    final handler = Pipeline().addMiddleware(logRequests()).addHandler(router.call);
    _server = await shelf_io.serve(handler, '0.0.0.0', 0);
    _port = _server!.port;

    print('Serving at http://$_localIp:$_port');
  }

  // --- 2. Stop Server ---
  Future<void> stopServer() async {
    await _server?.close();
    _server = null;
    _port = 0;
  }

  // --- 3. File Management ---
  void addFile(File file) {
    if (!_sharedFiles.any((f) => f.path == file.path)) {
      _sharedFiles.add(file);
    }
  }

  void removeFile(File file) {
    _sharedFiles.removeWhere((f) => f.path == file.path);
  }

  void clearFiles() {
    _sharedFiles.clear();
  }
}
