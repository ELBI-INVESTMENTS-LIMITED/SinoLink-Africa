import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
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
  bool _failed = false;
  Role? _wrongApp; // the account is real but belongs in the other app
  bool _locked = false; // too many wrong tries: the server refuses further attempts for a while (FR-AUTH-06)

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
      _wrongApp = null;
    });
    try {
      await ref.read(authProvider.notifier).signIn(_id.text.trim(), _pw.text);
      // Signing in swaps the home screen for the person's own view; close this screen and the ones under it.
      nav.popUntil((r) => r.isFirst);
    } catch (e) {
      final tooMany = e is DioException && e.response?.statusCode == 429;
      final wrong = e is WrongAppException ? e.role : null;
      if (mounted) {
        setState(() {
          _locked = tooMany;
          _wrongApp = wrong;
          _failed = !tooMany && wrong == null;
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
                if (_wrongApp != null) ...[
                  const SizedBox(height: 12),
                  Text(_wrongApp!.isBuyer ? l.wrongAppBuyer : l.wrongAppPartner, style: const TextStyle(color: AppColors.error, fontSize: 14, fontWeight: FontWeight.w600)),
                ],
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
