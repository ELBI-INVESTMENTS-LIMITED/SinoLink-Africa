import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/api_client.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import 'notifications_repository.dart';

String _category(AppLocalizations l, String c) => switch (c) {
      'ORDERS' => l.catOrders,
      'PAYMENTS' => l.catPayments,
      'QUOTES' => l.catQuotes,
      'MESSAGES' => l.catMessages,
      _ => l.catAccount,
    };

String _channel(AppLocalizations l, String c) => switch (c) {
      'EMAIL' => l.channelEmail,
      'SMS' => l.channelSms,
      _ => l.channelPush,
    };

/// One switch per category and channel. The in-app list always receives everything; these control what is sent outside.
class NotificationPrefsScreen extends ConsumerWidget {
  const NotificationPrefsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final prefs = ref.watch(notificationPrefsProvider);

    Future<void> set(String category, String channel, bool enabled) async {
      try {
        await ref.read(dioProvider).put('/notification-preferences', data: {'category': category, 'channel': channel, 'enabled': enabled});
        ref.invalidate(notificationPrefsProvider);
      } on DioException catch (e) {
        if (!context.mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(errorCode(e) == 'PREFERENCE_REQUIRED' ? l.keepOneAccountChannel : l.saveFailed)));
        ref.invalidate(notificationPrefsProvider);
      }
    }

    return Scaffold(
      appBar: AppBar(title: Text(l.notificationSettings)),
      body: prefs.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(notificationPrefsProvider), child: Text(l.retry))),
        data: (list) => ListView(padding: const EdgeInsets.all(16), children: [
          Text(l.inAppAlways, style: Theme.of(context).textTheme.bodySmall),
          for (final p in list) ...[
            const SizedBox(height: 16),
            Text(_category(l, p['category'] as String), style: Theme.of(context).textTheme.titleSmall),
            for (final ch in ['PUSH', 'EMAIL', 'SMS'])
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                dense: true,
                title: Text(_channel(l, ch)),
                value: (p['channels'] as Map)[ch] == true,
                onChanged: (v) => set(p['category'] as String, ch, v),
              ),
          ],
        ]),
      ),
    );
  }
}
