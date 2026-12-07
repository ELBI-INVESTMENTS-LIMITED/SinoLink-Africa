import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'api/api_client.dart';

/// Things the person did while the phone had no connection, kept on the phone until they can be sent (NFR-USA-02).
/// Two kinds are queued, both safe to send late: a new request, saved as a draft (the person publishes it when ready),
/// and a shipment tracking step, which carries the time it happened. The queue is emptied when the person signs out, so
/// it never goes out under someone else's account.
abstract class QueueStore {
  Future<String?> read();
  Future<void> write(String value);
  Future<void> clear();
}

class SecureQueueStore implements QueueStore {
  SecureQueueStore([FlutterSecureStorage? s]) : _s = s ?? const FlutterSecureStorage();
  final FlutterSecureStorage _s;
  static const _key = 'offline_queue';
  @override
  Future<String?> read() => _s.read(key: _key);
  @override
  Future<void> write(String value) => _s.write(key: _key, value: value);
  @override
  Future<void> clear() => _s.delete(key: _key);
}

class MemoryQueueStore implements QueueStore {
  String? _v;
  @override
  Future<String?> read() async => _v;
  @override
  Future<void> write(String value) async => _v = value;
  @override
  Future<void> clear() async => _v = null;
}

class OfflineQueue {
  OfflineQueue(this._store);
  final QueueStore _store;
  bool _flushing = false;

  Future<List<Map<String, dynamic>>> _load() async {
    final raw = await _store.read();
    if (raw == null || raw.isEmpty) return [];
    try {
      return [for (final e in jsonDecode(raw) as List) Map<String, dynamic>.from(e as Map)];
    } catch (_) {
      return [];
    }
  }

  Future<int> count() async => (await _load()).length;

  /// Keeps a new request to be saved as a draft later.
  Future<void> addRequestDraft(Map<String, dynamic> body) async {
    final all = await _load();
    all.add({'kind': 'REQUEST_DRAFT', 'body': body, 'at': DateTime.now().toIso8601String()});
    await _store.write(jsonEncode(all));
  }

  /// Keeps a shipment tracking step to be posted to [path] later. [body] carries `occurredAt`, the time it happened,
  /// so the timeline shows when the parcel really moved and not when the phone found a signal.
  Future<void> addTracking(String path, Map<String, dynamic> body) async {
    final all = await _load();
    all.add({'kind': 'TRACKING', 'path': path, 'body': body, 'at': DateTime.now().toIso8601String()});
    await _store.write(jsonEncode(all));
  }

  Future<void> clear() => _store.clear();

  /// Sends what is waiting, oldest first. Stops at the first item the network still cannot take; an item the server
  /// refuses is dropped so it cannot block the rest. Returns how many were sent.
  Future<int> flush(Dio dio) async {
    if (_flushing) return 0;
    _flushing = true;
    var sent = 0;
    try {
      final all = await _load();
      final left = <Map<String, dynamic>>[];
      var stopped = false;
      for (final item in all) {
        if (stopped) {
          left.add(item);
          continue;
        }
        try {
          if (item['kind'] == 'REQUEST_DRAFT') await dio.post('/requests', data: item['body']);
          if (item['kind'] == 'TRACKING') await dio.post(item['path'] as String, data: item['body']);
          sent++;
        } on DioException catch (e) {
          if (isOffline(e)) {
            stopped = true;
            left.add(item);
          }
        }
      }
      if (left.isEmpty) {
        await _store.clear();
      } else {
        await _store.write(jsonEncode(left));
      }
    } finally {
      _flushing = false;
    }
    return sent;
  }
}
