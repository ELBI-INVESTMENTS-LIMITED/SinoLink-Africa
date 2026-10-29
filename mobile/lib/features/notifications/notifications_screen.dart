import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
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
            child: ListView(padding: const EdgeInsets.all(16), children: [
              for (final n in items) ...[
                // Unread items carry an amber edge and a New chip (design BA-18).
                PCard(
                  borderColor: n['readAt'] == null ? AppColors.amber : AppColors.border,
                  onTap: () => _open(context, ref, n),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Padding(padding: const EdgeInsets.only(right: 10, top: 2), child: Icon(_icon(n['category'] as String), size: 20, color: AppColors.muted)),
                      Expanded(child: Text(n['title'] as String, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16))),
                      if (n['readAt'] == null) ...[const SizedBox(width: 8), StatusChip(l.newChip, Tone.warn)],
                    ]),
                    const SizedBox(height: 4),
                    Text('${n['body']}', style: const TextStyle(fontSize: 14, color: AppColors.muted)),
                    const SizedBox(height: 2),
                    Text(_ago(l, n['createdAt'] as String), style: const TextStyle(fontSize: 13, color: AppColors.muted)),
                  ]),
                ),
                const SizedBox(height: 12),
              ],
            ]),
          );
        },
      ),
    );
  }
}
