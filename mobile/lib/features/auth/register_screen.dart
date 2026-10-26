import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../l10n/app_localizations.dart';
import 'auth_controller.dart';
import 'verify_screen.dart';

final _phone = RegExp(r'^\+[1-9]\d{7,14}$');
final _email = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');

/// What the person types is an email address or a phone number with country code; anything else is rejected before it
/// reaches the server.
bool isValidIdentifier(String v) => _email.hasMatch(v) || _phone.hasMatch(v);

String roleLabel(AppLocalizations l, Role r) => switch (r) {
      Role.buyerIndividual => l.roleBuyerIndividual,
      Role.buyerBusiness => l.roleBuyerBusiness,
      Role.agent => l.roleAgent,
      Role.supplier => l.roleSupplier,
      Role.logistics => l.roleLogistics,
    };

class RegisterScreen extends ConsumerStatefulWidget {
  const RegisterScreen({super.key});

  @override
  ConsumerState<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends ConsumerState<RegisterScreen> {
  final _form = GlobalKey<FormState>();
  final _id = TextEditingController();
  final _pw = TextEditingController();
  final _pw2 = TextEditingController();
  Role? _role;
  bool _terms = false;
  bool _termsMissing = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _id.dispose();
    _pw.dispose();
    _pw2.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final l = AppLocalizations.of(context);
    final valid = _form.currentState!.validate();
    setState(() => _termsMissing = !_terms);
    if (!valid || !_terms) return;
    final id = _id.text.trim();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(authProvider.notifier).register(identifier: id, password: _pw.text, role: _role!);
      if (!mounted) return;
      await Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => VerifyScreen(identifier: id, password: _pw.text)));
    } on DioException catch (e) {
      if (mounted) setState(() => _error = e.response?.statusCode == 409 ? l.accountExists : l.registerFailed);
    } catch (_) {
      if (mounted) setState(() => _error = l.registerFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: Text(l.createAccount)),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 400),
              child: Form(
                key: _form,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(l.signUpTitle, style: Theme.of(context).textTheme.headlineSmall),
                    const SizedBox(height: 24),
                    DropdownButtonFormField<Role>(
                      initialValue: _role,
                      isExpanded: true,
                      decoration: InputDecoration(labelText: l.iAmA),
                      items: [for (final r in Role.values) DropdownMenuItem(value: r, child: Text(roleLabel(l, r)))],
                      onChanged: (r) => setState(() => _role = r),
                      validator: (r) => r == null ? l.iAmA : null,
                    ),
                    const SizedBox(height: 16),
                    TextFormField(
                      controller: _id,
                      keyboardType: TextInputType.emailAddress,
                      autofillHints: const [AutofillHints.username],
                      decoration: InputDecoration(labelText: l.emailOrPhone),
                      validator: (v) => isValidIdentifier((v ?? '').trim()) ? null : l.invalidEmailOrPhone,
                    ),
                    const SizedBox(height: 16),
                    TextFormField(
                      controller: _pw,
                      obscureText: true,
                      autofillHints: const [AutofillHints.newPassword],
                      decoration: InputDecoration(labelText: l.password, helperText: l.passwordHelp),
                      validator: (v) => (v ?? '').length >= 10 ? null : l.passwordTooShort,
                    ),
                    const SizedBox(height: 16),
                    TextFormField(
                      controller: _pw2,
                      obscureText: true,
                      decoration: InputDecoration(labelText: l.confirmPassword),
                      validator: (v) => v == _pw.text ? null : l.passwordsDontMatch,
                    ),
                    const SizedBox(height: 8),
                    CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      controlAffinity: ListTileControlAffinity.leading,
                      value: _terms,
                      onChanged: (v) => setState(() {
                        _terms = v ?? false;
                        _termsMissing = false;
                      }),
                      title: Text(l.acceptTermsLabel),
                      subtitle: _termsMissing ? Text(l.mustAcceptTerms, style: TextStyle(color: scheme.error)) : null,
                    ),
                    if (_error != null) ...[
                      const SizedBox(height: 8),
                      Text(_error!, style: TextStyle(color: scheme.error)),
                    ],
                    const SizedBox(height: 16),
                    FilledButton(
                      onPressed: _busy ? null : _submit,
                      child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(l.createAccount),
                    ),
                    TextButton(onPressed: _busy ? null : () => Navigator.of(context).pop(), child: Text(l.haveAccount)),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
