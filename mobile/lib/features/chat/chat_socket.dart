import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;
import '../../core/api/api_client.dart';
import '../auth/auth_controller.dart';

/// A pushed chat message: `{threadId, message}` exactly as the server sends it.
typedef ChatEvent = Map<String, dynamic>;

/// One socket per signed-in session, shared by the thread list and open chats. The socket only receives;
/// sending goes through REST. It reconnects with whatever access token is current, so a rotated token is picked up.
final chatEventsProvider = StreamProvider<ChatEvent>((ref) {
  final controller = StreamController<ChatEvent>.broadcast();
  final store = ref.watch(tokenStoreProvider);
  ref.watch(authProvider.select((a) => a.epoch)); // a new sign-in needs a new socket
  io.Socket? socket;
  var closed = false;

  Future<void> connect() async {
    final tokens = await store.read();
    if (closed || tokens == null) return;
    // API_BASE_URL is .../api/v1; the socket lives at the host root under /ws.
    socket = io.io(
      Uri.parse(apiBaseUrl).origin,
      io.OptionBuilder()
          .setTransports(['websocket'])
          .setPath('/ws')
          .setAuth({'token': tokens.access})
          .disableAutoConnect()
          .build(),
    );
    socket!
      ..on('message', (data) {
        if (data is Map) controller.add(Map<String, dynamic>.from(data));
      })
      // The server disconnects on a stale token; retry with a fresh one after a pause.
      ..onDisconnect((_) {
        if (closed) return;
        Future.delayed(const Duration(seconds: 5), () {
          if (closed) return;
          socket?.dispose();
          connect();
        });
      })
      ..connect();
  }

  connect();
  ref.onDispose(() {
    closed = true;
    socket?.dispose();
    controller.close();
  });
  return controller.stream;
});
