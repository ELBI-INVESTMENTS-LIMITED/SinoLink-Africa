import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';

final ordersProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final r = await ref.watch(dioProvider).get('/orders', queryParameters: {'limit': 50});
  return [for (final o in r.data['items'] as List) Map<String, dynamic>.from(o as Map)];
});

final orderDetailProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  final r = await ref.watch(dioProvider).get('/orders/$id');
  return Map<String, dynamic>.from(r.data as Map);
});

final orderReviewProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  final r = await ref.watch(dioProvider).get('/orders/$id/review');
  return Map<String, dynamic>.from(r.data as Map);
});
