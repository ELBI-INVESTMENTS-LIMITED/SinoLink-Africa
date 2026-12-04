import 'dart:convert';
import 'dart:io';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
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

  // NFR-CMPL-03: everything held about the person, as a file they can open or share.
  Future<void> _exportData() async {
    final l = AppLocalizations.of(context);
    setState(() => _busy = true);
    try {
      final r = await ref.read(dioProvider).get('/privacy/export');
      final file = File('${(await getTemporaryDirectory()).path}/sinolink-my-data.json');
      await file.writeAsString(const JsonEncoder.withIndent('  ').convert(r.data));
      await OpenFilex.open(file.path, type: 'application/json');
    } catch (_) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.dataDownloadFailed)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // Erases the account after the password is entered again. The server says why when it cannot (an order in progress).
  Future<void> _deleteAccount() async {
    final l = AppLocalizations.of(context);
    final password = await showDialog<String>(context: context, builder: (_) => _PasswordDialog(l: l));
    if (password == null || !mounted) return;
    final nav = Navigator.of(context);
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);
    try {
      await ref.read(dioProvider).post('/privacy/delete-account', data: {'password': password});
      await ref.read(authProvider.notifier).signedOut();
      nav.popUntil((r) => r.isFirst);
    } on DioException catch (e) {
      final data = e.response?.data;
      final said = data is Map && data['error'] is Map ? data['error']['message'] as String? : null;
      messenger.showSnackBar(SnackBar(content: Text(said ?? l.deleteAccountFailed)));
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
        PickDropdown<String>(
          label: l.language,
          value: (widget.role?.allowsChinese ?? false) && locale == 'zh' ? 'zh' : 'en',
          items: [('en', l.languageEnglish), if (widget.role?.allowsChinese ?? false) ('zh', l.languageChinese)],
          onChanged: _setLocale,
        ),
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
        Eyebrow(l.yourData),
        const SizedBox(height: 8),
        PCard(
          onTap: _busy ? null : _exportData,
          child: Row(children: [
            const Icon(Icons.download_outlined, color: AppColors.info),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(l.downloadMyData, style: const TextStyle(fontWeight: FontWeight.w600)),
              Text(l.downloadMyDataHint, style: const TextStyle(fontSize: 13, color: AppColors.muted)),
            ])),
          ]),
        ),
        const SizedBox(height: 10),
        TextButton(
          onPressed: _busy ? null : _deleteAccount,
          style: TextButton.styleFrom(foregroundColor: AppColors.error),
          child: Text(l.deleteMyAccount),
        ),
        const SizedBox(height: 8),
        OutlinedButton(
          onPressed: _busy ? null : _logOut,
          style: OutlinedButton.styleFrom(foregroundColor: AppColors.error, side: const BorderSide(color: AppColors.error, width: 2)),
          child: Text(l.signOut),
        ),
      ]),
    );
  }
}

/// Asks for the password before an account is erased; owns its controller so it is disposed after the dialog is gone.
class _PasswordDialog extends StatefulWidget {
  const _PasswordDialog({required this.l});
  final AppLocalizations l;

  @override
  State<_PasswordDialog> createState() => _PasswordDialogState();
}

class _PasswordDialogState extends State<_PasswordDialog> {
  final _pw = TextEditingController();

  @override
  void dispose() {
    _pw.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.l;
    return AlertDialog(
      title: Text(l.deleteMyAccount),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(l.deleteAccountWarn, style: const TextStyle(fontSize: 14, height: 1.4)),
        const SizedBox(height: 12),
        TextField(controller: _pw, obscureText: true, onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: l.deleteAccountPassword)),
      ]),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: Text(l.cancel)),
        TextButton(
          onPressed: _pw.text.isEmpty ? null : () => Navigator.pop(context, _pw.text),
          style: TextButton.styleFrom(foregroundColor: AppColors.error),
          child: Text(l.deleteAccountConfirm),
        ),
      ],
    );
  }
}
