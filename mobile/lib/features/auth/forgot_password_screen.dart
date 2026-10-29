import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import 'auth_controller.dart';
import 'register_screen.dart' show isValidIdentifier;

enum _Stage { contact, code, done }

/// Reset password: ask for a code at the contact, then choose a new password with it.
class ForgotPasswordScreen extends ConsumerStatefulWidget {
  const ForgotPasswordScreen({super.key, this.identifier = ''});

  /// Pre-filled from the log in screen when the person already typed it.
  final String identifier;

  @override
  ConsumerState<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends ConsumerState<ForgotPasswordScreen> {
  final _form = GlobalKey<FormState>();
  late final _id = TextEditingController(text: widget.identifier);
  final _code = TextEditingController();
  final _pw = TextEditingController();
  final _pw2 = TextEditingController();
  _Stage _stage = _Stage.contact;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    for (final c in [_id, _code, _pw, _pw2]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _sendCode() async {
    final l = AppLocalizations.of(context);
    if (!_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(authProvider.notifier).forgotPassword(_id.text.trim());
      if (mounted) setState(() => _stage = _Stage.code);
    } on DioException {
      if (mounted) setState(() => _error = l.registerFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _reset() async {
    final l = AppLocalizations.of(context);
    if (!_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(authProvider.notifier).resetPassword(identifier: _id.text.trim(), code: _code.text, newPassword: _pw.text);
      if (mounted) setState(() => _stage = _Stage.done);
    } on DioException catch (e) {
      if (mounted) setState(() => _error = e.response?.statusCode == 400 ? l.invalidCode : l.registerFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    const errorStyle = TextStyle(color: AppColors.error, fontSize: 14, fontWeight: FontWeight.w600);
    Widget spinnerOr(String label) => _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(label);

    final children = switch (_stage) {
      _Stage.contact => <Widget>[
          Text(l.resetIntro, style: const TextStyle(fontSize: 15, height: 1.45, color: AppColors.text2)),
          const SizedBox(height: 16),
          LabeledField(
            label: l.emailOrPhone,
            controller: _id,
            keyboardType: TextInputType.emailAddress,
            autofillHints: const [AutofillHints.username],
            validator: (v) => isValidIdentifier((v ?? '').trim()) ? null : l.invalidEmailOrPhone,
          ),
          if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: errorStyle)),
          const SizedBox(height: 16),
          FilledButton(onPressed: _busy ? null : _sendCode, child: spinnerOr(l.sendResetCode)),
          const SizedBox(height: 10),
          OutlinedButton(onPressed: _busy ? null : () => Navigator.of(context).pop(), child: Text(l.backToLogin)),
        ],
      _Stage.code => <Widget>[
          Banner12(l.resetCodeSent),
          const SizedBox(height: 16),
          LabeledField(
            label: l.codeLabel,
            controller: _code,
            keyboardType: TextInputType.number,
            maxLength: 6,
            hint: '000000',
            textAlign: TextAlign.center,
            style: monoStyle(size: 24).copyWith(letterSpacing: 7),
            autofillHints: const [AutofillHints.oneTimeCode],
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            validator: (v) => (v ?? '').length == 6 ? null : l.enterSixDigits,
          ),
          const SizedBox(height: 6),
          LabeledField(label: l.newPassword, controller: _pw, obscure: true, autofillHints: const [AutofillHints.newPassword], helper: l.passwordHelp, validator: (v) => (v ?? '').length >= 10 ? null : l.passwordTooShort),
          const SizedBox(height: 14),
          LabeledField(label: l.confirmPassword, controller: _pw2, obscure: true, validator: (v) => v == _pw.text ? null : l.passwordsDontMatch),
          if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: errorStyle)),
          const SizedBox(height: 16),
          FilledButton(onPressed: _busy ? null : _reset, child: spinnerOr(l.resetPasswordAction)),
          const SizedBox(height: 10),
          OutlinedButton(onPressed: _busy ? null : _sendCode, child: Text(l.resendCode)),
        ],
      _Stage.done => <Widget>[
          Banner12(l.passwordChanged),
          const SizedBox(height: 16),
          FilledButton(onPressed: () => Navigator.of(context).pop(), child: Text(l.backToLogin)),
        ],
    };

    return Scaffold(
      appBar: AppBar(title: Text(l.resetTitle)),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 400), child: Form(key: _form, child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children))),
          ),
        ),
      ),
    );
  }
}
