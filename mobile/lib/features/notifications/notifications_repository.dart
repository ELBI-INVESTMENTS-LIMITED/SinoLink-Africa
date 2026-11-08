import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';

final notificationsProvider = FutureProvider.autoDispose<Json>((ref) async {
  final dio = ref.watch(dioProvider);
  final first = await dio.get('/notifications', queryParameters: {'limit': 50});
  final data = Map<String, dynamic>.from(first.data as Map);
  final items = <Json>[
    for (final n in data['items'] as List) Map<String, dynamic>.from(n as Map)
  ];
  var cursor = data['next_cursor'];
  for (var page = 1;
      cursor is String && cursor.isNotEmpty && page < 20;
      page++) {
    final response = await dio.get('/notifications',
        queryParameters: {'limit': 50, 'cursor': cursor});
    final next = Map<String, dynamic>.from(response.data as Map);
    items.addAll([
      for (final n in next['items'] as List) Map<String, dynamic>.from(n as Map)
    ]);
    cursor = next['next_cursor'];
  }
  return {...data, 'items': items};
});

/// Unread count for the bell. Cheap: asks for one row and reads the count the API sends alongside it.
final unreadCountProvider = FutureProvider.autoDispose<int>((ref) async {
  final r = await ref
      .watch(dioProvider)
      .get('/notifications', queryParameters: {'limit': 1});
  return (r.data['unread'] as num).toInt();
});

final notificationPrefsProvider =
    FutureProvider.autoDispose<List<Json>>((ref) async {
  final r = await ref.watch(dioProvider).get('/notification-preferences');
  return [for (final p in r.data as List) Map<String, dynamic>.from(p as Map)];
});

final orderSummaryProvider = FutureProvider.autoDispose<Json>((ref) async {
  final r = await ref.watch(dioProvider).get('/orders/summary');
  return Map<String, dynamic>.from(r.data as Map);
});
