import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/features/orders/orders_screen.dart';

Map<String, dynamic> _o(String id, String status, String createdAt) => {'id': id, 'status': status, 'createdAt': createdAt};

void main() {
  final now = DateTime.utc(2026, 11, 12);
  final orders = [
    _o('new-paid', 'PAID', '2026-11-10T10:00:00Z'),
    _o('new-done', 'COMPLETED', '2026-11-01T10:00:00Z'),
    _o('mid-dispute', 'DISPUTED', '2026-09-30T10:00:00Z'),
    _o('old-refund', 'REFUNDED', '2026-06-01T10:00:00Z'),
    _o('old-cancel', 'CANCELLED', '2026-05-01T10:00:00Z'),
  ];
  List<String> ids(OrderStatusFilter s, OrderDateFilter d) => [for (final o in filterOrders(orders, s, d, now: now)) o['id'] as String];

  test('all and any time keep everything', () {
    expect(ids(OrderStatusFilter.all, OrderDateFilter.any), hasLength(5));
  });
  test('active is everything not finished, disputes included', () {
    expect(ids(OrderStatusFilter.active, OrderDateFilter.any), ['new-paid', 'mid-dispute']);
  });
  test('completed and cancelled (cancelled covers refunded)', () {
    expect(ids(OrderStatusFilter.completed, OrderDateFilter.any), ['new-done']);
    expect(ids(OrderStatusFilter.cancelled, OrderDateFilter.any), ['old-refund', 'old-cancel']);
  });
  test('date windows cut by creation date', () {
    expect(ids(OrderStatusFilter.all, OrderDateFilter.last30), ['new-paid', 'new-done']);
    expect(ids(OrderStatusFilter.all, OrderDateFilter.last90), ['new-paid', 'new-done', 'mid-dispute']);
  });
  test('status and date combine', () {
    expect(ids(OrderStatusFilter.active, OrderDateFilter.last30), ['new-paid']);
  });
}
