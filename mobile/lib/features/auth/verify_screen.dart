import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../l10n/app_localizations.dart';
import 'auth_controller.dart';

/// Second step of sign-up: the person types the code they were sent, then is signed in with the details they just chose.
/// The password only lives in this screen's memory for that sign-in.
class VerifyScreen extends ConsumerStatefulWidget {
  const VerifyScreen({super.key, required this.identifier, required this.password});
  final String identifier;
  final String password;

  @override
  ConsumerState<VerifyScreen> createState() => _VerifyScreenState();
}

class _VerifyScreenState extends ConsumerState<VerifyScreen> {
  final _code = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final l = AppLocalizations.of(context);
    if (_code.text.length != 6) {
      setState(() => _error = l.invalidCode);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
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
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 400),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(l.verifySent(widget.identifier)),
                  const SizedBox(height: 24),
                  TextField(
                    controller: _code,
                    autofocus: true,
                    keyboardType: TextInputType.number,
                    maxLength: 6,
                    autofillHints: const [AutofillHints.oneTimeCode],
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                    decoration: InputDecoration(labelText: l.codeLabel),
                    onSubmitted: (_) => _submit(),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 4),
                    Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                  ],
                  const SizedBox(height: 16),
                  FilledButton(
                    onPressed: _busy ? null : _submit,
                    child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(l.verifyCode),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
