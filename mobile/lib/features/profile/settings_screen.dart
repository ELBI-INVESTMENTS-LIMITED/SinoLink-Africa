import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../notifications/notification_prefs_screen.dart';
import '../requests/requests_repository.dart' show currenciesProvider;
import 'profile_repository.dart';

/// The sessions other than the one in use: these are what "Sign out other devices" ends.
List<Json> otherSessions(List<Json> sessions, String? currentId) => [for (final s in sessions) if (s['id'] != currentId) s];

/// Settings (design BA-20): language, how to be notified, the devices signed in, and log out.
class SettingsScreen extends ConsumerStatefulWidget {
  const SettingsScreen({super.key, this.role});

  /// Providers can read the app in Chinese as well as English; buyers have English only.
  final Role? role;

  @override
  ConsumerState<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends ConsumerState<SettingsScreen> {
  bool _busy = false;
  bool _ended = false;
  bool _failed = false;

  Future<void> _signOutOthers(List<Json> others) async {
    setState(() {
      _busy = true;
      _failed = false;
      _ended = false;
    });
    try {
      final dio = ref.read(dioProvider);
      for (final s in others) {
        await dio.delete('/auth/sessions/${s['id']}');
      }
      ref.invalidate(sessionsProvider);
      if (mounted) setState(() => _ended = true);
    } on DioException {
      ref.invalidate(sessionsProvider);
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Saves the chosen language on the profile. The profile endpoint takes the whole profile, so the rest is sent back as it is.
  Future<void> _setLocale(String locale) => _saveProfile(locale: locale);

  /// The currency new requests start in (FR-PRF-09).
  Future<void> _setCurrency(String code) => _saveProfile(currency: code);

  Future<void> _saveProfile({String? locale, String? currency}) async {
    final p = ref.read(profileProvider).valueOrNull;
    if (p == null) return;
    setState(() {
      _busy = true;
      _failed = false;
    });
    try {
      await ref.read(dioProvider).put('/profile', data: {
        'displayName': p['displayName'],
        if ((p['businessName'] as String?)?.isNotEmpty == true) 'businessName': p['businessName'],
        'countryCode': p['countryCode'],
        if ((p['city'] as String?)?.isNotEmpty == true) 'city': p['city'],
        if ((p['bio'] as String?)?.isNotEmpty == true) 'bio': p['bio'],
        'languages': p['languages'] ?? <String>[],
        'locale': locale ?? p['locale'] ?? 'en',
        if ((currency ?? p['preferredCurrency']) != null) 'preferredCurrency': currency ?? p['preferredCurrency'],
      });
      ref.invalidate(profileProvider);
    } on DioException {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _logOut() async {
    final nav = Navigator.of(context);
    await ref.read(authProvider.notifier).signOut();
    // Signing out swaps the home screen for the welcome screen; close this one and the ones under it.
    nav.popUntil((r) => r.isFirst);
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final sessions = ref.watch(sessionsProvider).valueOrNull;
    final currentId = ref.watch(meProvider).valueOrNull?['sessionId'] as String?;
    final others = sessions == null ? const <Json>[] : otherSessions(sessions, currentId);
    final locale = (ref.watch(profileProvider).valueOrNull?['locale'] as String?) ?? 'en';
    return Scaffold(
      appBar: AppBar(title: Text(l.settings)),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Eyebrow(l.language),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: [
          Pill(label: l.languageEnglish, selected: (widget.role?.allowsChinese ?? false) ? locale == 'en' : true, onTap: () => (widget.role?.allowsChinese ?? false) ? _setLocale('en') : null),
          if (widget.role?.allowsChinese ?? false) Pill(label: l.languageChinese, selected: locale == 'zh', onTap: () => _setLocale('zh')),
        ]),
        const SizedBox(height: 18),
        Eyebrow(l.preferredCurrency),
        const SizedBox(height: 8),
        PickDropdown<String>(
          label: l.preferredCurrency,
          value: ref.watch(profileProvider).valueOrNull?['preferredCurrency'] as String?,
          items: [for (final c in ref.watch(currenciesProvider).valueOrNull ?? const <Json>[]) (c['code'] as String, currencyLabel(c))],
          onChanged: _setCurrency,
        ),
        const SizedBox(height: 4),
        Text(l.preferredCurrencyHint, style: const TextStyle(fontSize: 13, color: AppColors.muted)),
        const SizedBox(height: 18),
        Eyebrow(l.notifyBy),
        const SizedBox(height: 8),
        PCard(
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NotificationPrefsScreen())),
          child: Row(children: [Expanded(child: Text(l.notificationSettings, style: const TextStyle(fontWeight: FontWeight.w600))), const Icon(Icons.chevron_right, color: AppColors.muted)]),
        ),
        const SizedBox(height: 18),
        Eyebrow(l.signedInDevices),
        const SizedBox(height: 8),
        PCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [Expanded(child: Text(l.thisPhone, style: const TextStyle(fontWeight: FontWeight.w700))), StatusChip(l.activeNow, Tone.ok)]),
          ]),
        ),
        for (final s in others) ...[
          const SizedBox(height: 10),
          PCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${s['device'] ?? '—'}', style: const TextStyle(fontWeight: FontWeight.w700)),
              const SizedBox(height: 2),
              Text(l.signedInSince((s['createdAt'] as String).substring(0, 10)), style: const TextStyle(fontSize: 14, color: AppColors.muted)),
            ]),
          ),
        ],
        if (sessions != null && others.isEmpty && !_ended) Padding(padding: const EdgeInsets.only(top: 10), child: Text(l.noOtherDevices, style: const TextStyle(fontSize: 14, color: AppColors.muted))),
        const SizedBox(height: 14),
        OutlinedButton(onPressed: _busy || others.isEmpty ? null : () => _signOutOthers(others), child: Text(l.signOutOthers)),
        if (_ended) Padding(padding: const EdgeInsets.only(top: 8), child: Text(l.othersSignedOut, style: const TextStyle(fontSize: 14, color: AppColors.primaryDark, fontWeight: FontWeight.w600))),
        if (_failed) Padding(padding: const EdgeInsets.only(top: 8), child: Text(l.saveFailed, style: const TextStyle(fontSize: 14, color: AppColors.error, fontWeight: FontWeight.w600))),
        const SizedBox(height: 18),
        OutlinedButton(
          onPressed: _busy ? null : _logOut,
          style: OutlinedButton.styleFrom(foregroundColor: AppColors.error, side: const BorderSide(color: AppColors.error, width: 2)),
          child: Text(l.signOut),
        ),
      ]),
    );
  }
}
