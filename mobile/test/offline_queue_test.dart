import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/offline_queue.dart';

class _Net extends Interceptor {
  _Net(this.script);
  final List<String> script; // one outcome per POST: ok, offline or refused
  final posted = <Object?>[];
  final paths = <String>[];
  @override
  void onRequest(RequestOptions o, RequestInterceptorHandler h) {
    posted.add(o.data);
    paths.add(o.path);
    final outcome = script.removeAt(0);
    if (outcome == 'ok') return h.resolve(Response(requestOptions: o, statusCode: 200, data: {'id': 'r1'}));
    if (outcome == 'offline') return h.reject(DioException(requestOptions: o, type: DioExceptionType.connectionError));
    h.reject(DioException(requestOptions: o, type: DioExceptionType.badResponse, response: Response(requestOptions: o, statusCode: 400)));
  }
}

Dio _dio(_Net n) => Dio()..interceptors.add(n);

void main() {
  test('a request written offline is kept, and goes out as a draft when the phone is back online (NFR-USA-02)', () async {
    final q = OfflineQueue(MemoryQueueStore());
    await q.addRequestDraft({'title': 'LED lanterns', 'quantity': 200});
    expect(await q.count(), 1);
    final net = _Net(['ok']);
    expect(await q.flush(_dio(net)), 1);
    expect(net.posted.single, {'title': 'LED lanterns', 'quantity': 200});
    expect(await q.count(), 0);
  });

  test('while still offline, everything stays queued and in order', () async {
    final q = OfflineQueue(MemoryQueueStore());
    await q.addRequestDraft({'title': 'first'});
    await q.addRequestDraft({'title': 'second'});
    final net = _Net(['offline']);
    expect(await q.flush(_dio(net)), 0);
    expect(net.posted, hasLength(1), reason: 'it stops at the first one that cannot go');
    expect(await q.count(), 2);
    final later = _Net(['ok', 'ok']);
    expect(await q.flush(_dio(later)), 2);
    expect(later.posted.map((p) => (p as Map)['title']), ['first', 'second']);
  });

  test('a request the server refuses is dropped so it cannot block the rest', () async {
    final q = OfflineQueue(MemoryQueueStore());
    await q.addRequestDraft({'title': 'bad'});
    await q.addRequestDraft({'title': 'good'});
    expect(await q.flush(_dio(_Net(['refused', 'ok']))), 1);
    expect(await q.count(), 0);
  });

  test('signing out empties the queue, and an empty or damaged store is safe', () async {
    final store = MemoryQueueStore();
    final q = OfflineQueue(store);
    await q.addRequestDraft({'title': 'mine'});
    await q.clear();
    expect(await q.count(), 0);
    await store.write('not json');
    expect(await q.count(), 0);
    expect(await q.flush(_dio(_Net([]))), 0);
  });

  test('a tracking step written offline goes to its own address with the time it happened, in order (NFR-USA-02)', () async {
    final q = OfflineQueue(MemoryQueueStore());
    await q.addTracking('/logistics/jobs/o1/tracking', {'note': 'Left the depot', 'status': 'IN_TRANSIT', 'occurredAt': '2026-12-07T08:00:00.000Z'});
    await q.addRequestDraft({'title': 'a new request'});
    await q.addTracking('/orders/o2/tracking', {'note': 'At customs', 'status': 'CUSTOMS', 'occurredAt': '2026-12-07T09:30:00.000Z'});
    expect(await q.count(), 3);
    final net = _Net(['ok', 'ok', 'ok']);
    expect(await q.flush(_dio(net)), 3);
    expect(net.paths, ['/logistics/jobs/o1/tracking', '/requests', '/orders/o2/tracking']);
    expect((net.posted.first as Map)['occurredAt'], '2026-12-07T08:00:00.000Z');
    expect((net.posted.last as Map)['status'], 'CUSTOMS');
    expect(await q.count(), 0);
  });

  test('a tracking step stays queued while offline, and one the server refuses is dropped', () async {
    final q = OfflineQueue(MemoryQueueStore());
    await q.addTracking('/orders/o1/tracking', {'note': 'first', 'occurredAt': '2026-12-07T08:00:00.000Z'});
    await q.addTracking('/orders/o1/tracking', {'note': 'second', 'occurredAt': '2026-12-07T09:00:00.000Z'});
    expect(await q.flush(_dio(_Net(['offline']))), 0);
    expect(await q.count(), 2);
    // The server refuses the first (for example the shipment already moved on) and takes the second.
    expect(await q.flush(_dio(_Net(['refused', 'ok']))), 1);
    expect(await q.count(), 0);
  });
}
