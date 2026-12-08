import 'dart:async' show unawaited;
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import 'auth_controller.dart';
import 'forgot_password_screen.dart';
import 'register_screen.dart';

/// Log in (design BA-04): phone or email, password, one filled action.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _id = TextEditingController();
  final _pw = TextEditingController();
  bool _busy = false;
  bool _remember = true;
  bool _failed = false;
  bool _locked = false; // too many wrong tries: the server refuses further attempts for a while (FR-AUTH-06)

  @override
  void initState() {
    super.initState();
    unawaited(_loadSaved());
  }

  /// Offers the email or phone the person asked to be remembered last time.
  Future<void> _loadSaved() async {
    try {
      final saved = await ref.read(tokenStoreProvider).readLastLogin();
      if (saved != null && saved.isNotEmpty && mounted && _id.text.isEmpty) _id.text = saved;
    } catch (_) {
      // Storage unavailable: nothing to prefill.
    }
  }

  @override
  void dispose() {
    _id.dispose();
    _pw.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final nav = Navigator.of(context);
    setState(() {
      _busy = true;
      _failed = false;
      _locked = false;
    });
    try {
      await ref.read(authProvider.notifier).signIn(_id.text.trim(), _pw.text, remember: _remember);
      // Signing in swaps the home screen for the person's own view; close this screen and the ones under it.
      nav.popUntil((r) => r.isFirst);
    } catch (e) {
      final tooMany = e is DioException && e.response?.statusCode == 429;
      if (mounted) {
        setState(() {
          _locked = tooMany;
          _failed = !tooMany;
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(l.logIn)),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 400),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                LabeledField(label: l.emailOrPhone, controller: _id, keyboardType: TextInputType.emailAddress, autofillHints: const [AutofillHints.username]),
                const SizedBox(height: 14),
                LabeledField(label: l.password, controller: _pw, obscure: true, autofillHints: const [AutofillHints.password], onSubmitted: (_) => _submit()),
                CheckboxListTile(
                  value: _remember,
                  onChanged: _busy ? null : (v) => setState(() => _remember = v ?? true),
                  title: Text(l.rememberMe),
                  subtitle: Text(l.rememberMeHint, style: const TextStyle(fontSize: 12)),
                  controlAffinity: ListTileControlAffinity.leading,
                  contentPadding: EdgeInsets.zero,
                  dense: true,
                ),
                if (_locked) ...[
                  const SizedBox(height: 12),
                  Text(l.signInLocked, style: const TextStyle(color: AppColors.error, fontSize: 14, fontWeight: FontWeight.w600)),
                ],
                if (_failed) ...[
                  const SizedBox(height: 12),
                  Text(l.signInFailed, style: const TextStyle(color: AppColors.error, fontSize: 14, fontWeight: FontWeight.w600)),
                ],
                const SizedBox(height: 20),
                FilledButton(
                  onPressed: _busy ? null : _submit,
                  child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(l.logIn),
                ),
                const SizedBox(height: 10),
                OutlinedButton(
                  onPressed: _busy ? null : () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ForgotPasswordScreen(identifier: _id.text.trim()))),
                  child: Text(l.forgotPassword),
                ),
                const SizedBox(height: 8),
                TextButton(
                  onPressed: _busy ? null : () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const RegisterScreen())),
                  child: Text(l.noAccountYet),
                ),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
