import 'dart:async';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;
import '../../core/api/api_client.dart';
import '../auth/auth_controller.dart';

/// A pushed chat event: `{threadId, message}` for a message, or `{threadId, typing: true}` when the other person is typing.
typedef ChatEvent = Map<String, dynamic>;

/// One socket per signed-in session, shared by the thread list and open chats. The socket only receives;
/// sending goes through REST. It reconnects with whatever access token is current, so a rotated token is picked up.
io.Socket? _activeSocket;

/// Tells the other person in a thread that you are typing. The server passes it on and forgets it.
void sendTyping(String threadId) => _activeSocket?.emit('typing', {'threadId': threadId});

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
      ..on('read', (data) {
        if (data is Map) controller.add({...Map<String, dynamic>.from(data), 'read': true});
      })
      ..on('typing', (data) {
        if (data is Map) controller.add({...Map<String, dynamic>.from(data), 'typing': true});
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
    _activeSocket = socket;
  }

  connect();
  ref.onDispose(() {
    closed = true;
    if (identical(_activeSocket, socket)) _activeSocket = null;
    socket?.dispose();
    controller.close();
  });
  return controller.stream;
});
