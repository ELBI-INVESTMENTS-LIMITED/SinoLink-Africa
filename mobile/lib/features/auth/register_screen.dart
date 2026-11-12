import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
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

/// Create account (design BA-02). The person chooses their group once; it decides which app views they get.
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
  bool _roleMissing = false;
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
    setState(() {
      _roleMissing = _role == null;
      _termsMissing = !_terms;
    });
    if (!valid || _role == null || !_terms) return;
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
    const errorStyle = TextStyle(color: AppColors.error, fontSize: 14, fontWeight: FontWeight.w600);
    return Scaffold(
      appBar: AppBar(title: Text(l.createAccount)),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 400),
              child: Form(
                key: _form,
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Text(l.iAmA, style: Theme.of(context).textTheme.labelMedium),
                  const SizedBox(height: 8),
                  Wrap(spacing: 8, runSpacing: 8, children: [
                    for (final r in rolesForApp(ref.watch(appFlavorProvider)))
                      Pill(label: roleLabel(l, r), selected: _role == r, onTap: () => setState(() {
                            _role = r;
                            _roleMissing = false;
                          })),
                  ]),
                  if (_roleMissing) Padding(padding: const EdgeInsets.only(top: 6), child: Text(l.chooseYourGroup, style: errorStyle)),
                  const SizedBox(height: 16),
                  LabeledField(
                    label: l.emailOrPhone,
                    controller: _id,
                    keyboardType: TextInputType.emailAddress,
                    autofillHints: const [AutofillHints.username],
                    validator: (v) => isValidIdentifier((v ?? '').trim()) ? null : l.invalidEmailOrPhone,
                  ),
                  const SizedBox(height: 14),
                  LabeledField(
                    label: l.password,
                    controller: _pw,
                    obscure: true,
                    autofillHints: const [AutofillHints.newPassword],
                    helper: l.passwordHelp,
                    validator: (v) => (v ?? '').length >= 10 ? null : l.passwordTooShort,
                  ),
                  const SizedBox(height: 14),
                  LabeledField(label: l.confirmPassword, controller: _pw2, obscure: true, validator: (v) => v == _pw.text ? null : l.passwordsDontMatch),
                  const SizedBox(height: 8),
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    value: _terms,
                    onChanged: (v) => setState(() {
                      _terms = v ?? false;
                      _termsMissing = false;
                    }),
                    title: Text(l.acceptTermsLabel, style: const TextStyle(fontSize: 15)),
                    subtitle: _termsMissing ? Text(l.mustAcceptTerms, style: errorStyle) : null,
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 8),
                    Text(_error!, style: errorStyle),
                  ],
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: _busy ? null : _submit,
                    child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(l.createAccount),
                  ),
                  TextButton(onPressed: _busy ? null : () => Navigator.of(context).pop(), child: Text(l.haveAccount)),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
