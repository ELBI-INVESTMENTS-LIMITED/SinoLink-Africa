import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../orders/order_detail_screen.dart';
import '../profile/profile_repository.dart';
import '../requests/request_detail_screen.dart';
import 'notification_prefs_screen.dart';
import 'notifications_repository.dart';

IconData _icon(String category) => switch (category) {
      'ORDERS' => Icons.inventory_2_outlined,
      'PAYMENTS' => Icons.payments_outlined,
      'QUOTES' => Icons.request_quote_outlined,
      'MESSAGES' => Icons.chat_bubble_outline,
      _ => Icons.person_outline,
    };

String _ago(AppLocalizations l, String iso) {
  final d = DateTime.now().difference(DateTime.parse(iso).toLocal());
  if (d.inMinutes < 1) return l.justNow;
  if (d.inHours < 1) return '${d.inMinutes} ${l.minutesShort}';
  if (d.inDays < 1) return '${d.inHours} ${l.hoursShort}';
  return '${d.inDays} ${l.daysShort}';
}

class NotificationsScreen extends ConsumerWidget {
  const NotificationsScreen({super.key, required this.role});
  final Role role;

  Future<void> _open(BuildContext context, WidgetRef ref, Json n) async {
    final dio = ref.read(dioProvider);
    if (n['readAt'] == null) {
      try {
        await dio.post('/notifications/${n['id']}/read');
      } on DioException {
        // Opening the item still works if marking it read fails.
      }
      ref.invalidate(notificationsProvider);
      ref.invalidate(unreadCountProvider);
    }
    final data = n['data'];
    if (data is! Map || !context.mounted) return;
    final orderId = data['orderId'] as String?;
    final requestId = data['requestId'] as String?;
    if (orderId != null) {
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => OrderDetailScreen(id: orderId)));
    } else if (requestId != null && role.isBuyer) {
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => RequestDetailScreen(id: requestId)));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final data = ref.watch(notificationsProvider);
    return Scaffold(
      appBar: AppBar(
        title: Text(l.notifications),
        actions: [
          IconButton(
            tooltip: l.markAllRead,
            icon: const Icon(Icons.done_all),
            onPressed: () async {
              await ref.read(dioProvider).post('/notifications/read-all');
              ref.invalidate(notificationsProvider);
              ref.invalidate(unreadCountProvider);
            },
          ),
          IconButton(
            tooltip: l.notificationSettings,
            icon: const Icon(Icons.tune),
            onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NotificationPrefsScreen())),
          ),
        ],
      ),
      body: data.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(notificationsProvider), child: Text(l.retry))),
        data: (d) {
          final items = [for (final i in d['items'] as List) Map<String, dynamic>.from(i as Map)];
          if (items.isEmpty) return Center(child: Text(l.noNotifications));
          return RefreshIndicator(
            onRefresh: () async => ref.invalidate(notificationsProvider),
            child: ListView(children: [
              for (final n in items)
                ListTile(
                  leading: Icon(_icon(n['category'] as String)),
                  title: Text(n['title'] as String, style: TextStyle(fontWeight: n['readAt'] == null ? FontWeight.w700 : FontWeight.w400)),
                  subtitle: Text('${n['body']}\n${_ago(l, n['createdAt'] as String)}'),
                  isThreeLine: true,
                  trailing: n['readAt'] == null ? const Icon(Icons.circle, size: 10) : null,
                  onTap: () => _open(context, ref, n),
                ),
            ]),
          );
        },
      ),
    );
  }
}
