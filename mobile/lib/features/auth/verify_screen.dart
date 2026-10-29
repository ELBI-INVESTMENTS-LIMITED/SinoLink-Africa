import 'dart:async';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import 'auth_controller.dart';
import 'register_screen.dart';

/// Verify your contact (design BA-03): a large numeric field, a visible resend timer and a way to change the contact.
/// Once the code is right the person is signed in with the details they just chose; the password only lives in this
/// screen's memory for that sign-in.
class VerifyScreen extends ConsumerStatefulWidget {
  const VerifyScreen({super.key, required this.identifier, required this.password, this.resendAfter = 60});
  final String identifier;
  final String password;

  /// Seconds before a new code can be requested. The server started its own window when the account was created.
  final int resendAfter;

  @override
  ConsumerState<VerifyScreen> createState() => _VerifyScreenState();
}

class _VerifyScreenState extends ConsumerState<VerifyScreen> {
  final _code = TextEditingController();
  Timer? _tick;
  late int _wait = widget.resendAfter;
  bool _busy = false;
  String? _error;
  String? _info;

  @override
  void initState() {
    super.initState();
    _startCountdown(_wait);
  }

  void _startCountdown(int seconds) {
    _tick?.cancel();
    setState(() => _wait = seconds);
    _tick = Timer.periodic(const Duration(seconds: 1), (t) {
      if (!mounted) return t.cancel();
      setState(() => _wait = _wait > 0 ? _wait - 1 : 0);
      if (_wait == 0) t.cancel();
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    _code.dispose();
    super.dispose();
  }

  String _clock(int s) => '${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')}';

  Future<void> _resend() async {
    final l = AppLocalizations.of(context);
    setState(() {
      _error = null;
      _info = null;
    });
    try {
      final next = await ref.read(authProvider.notifier).resendCode(widget.identifier);
      if (!mounted) return;
      _startCountdown(next);
      setState(() => _info = l.codeResent);
    } on DioException {
      if (mounted) setState(() => _error = l.registerFailed);
    }
  }

  Future<void> _submit() async {
    final l = AppLocalizations.of(context);
    if (_code.text.length != 6) {
      setState(() => _error = l.enterSixDigits);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    final auth = ref.read(authProvider.notifier);
    final nav = Navigator.of(context);
    try {
      await auth.verifyCode(widget.identifier, _code.text);
      await auth.signIn(widget.identifier, widget.password);
      // Signing in swaps the home screen for the person's own view; close this screen and the ones under it.
      nav.popUntil((r) => r.isFirst);
    } on DioException catch (e) {
      if (mounted) setState(() => _error = e.response?.statusCode == 400 ? l.invalidCode : l.signInFailed);
    } catch (_) {
      if (mounted) setState(() => _error = l.signInFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(l.verifyTitle)),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 400),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Text(l.verifySent(widget.identifier), style: const TextStyle(fontSize: 16, height: 1.45)),
                const SizedBox(height: 20),
                LabeledField(
                  label: l.codeLabel,
                  controller: _code,
                  autofocus: true,
                  keyboardType: TextInputType.number,
                  maxLength: 6,
                  hint: '000000',
                  textAlign: TextAlign.center,
                  style: monoStyle(size: 24).copyWith(letterSpacing: 7),
                  autofillHints: const [AutofillHints.oneTimeCode],
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  onSubmitted: (_) => _submit(),
                ),
                if (_error != null) Text(_error!, style: const TextStyle(color: AppColors.error, fontSize: 14, fontWeight: FontWeight.w600)),
                if (_info != null) Padding(padding: const EdgeInsets.only(top: 4), child: Banner12(_info!)),
                const SizedBox(height: 8),
                if (_wait > 0)
                  Text(l.resendIn(_clock(_wait)), style: const TextStyle(fontSize: 14, color: AppColors.muted))
                else
                  Align(alignment: Alignment.centerLeft, child: TextButton(onPressed: _busy ? null : _resend, child: Text(l.resendCode))),
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: _busy ? null : _submit,
                  child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(l.verifyContinue),
                ),
                const SizedBox(height: 10),
                OutlinedButton(
                  onPressed: _busy ? null : () => Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const RegisterScreen())),
                  child: Text(l.changeContact),
                ),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
