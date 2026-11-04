import 'package:flutter/material.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import 'login_screen.dart';
import 'register_screen.dart';

/// First screen for someone signed out (design BA-01): three promises, then two clear choices.
/// Create account is the filled action; Log in is the quieter one.
class WelcomeScreen extends StatefulWidget {
  const WelcomeScreen({super.key});

  @override
  State<WelcomeScreen> createState() => _WelcomeScreenState();
}

class _WelcomeScreenState extends State<WelcomeScreen> {
  final _pages = PageController();
  int _slide = 0;
  static const _count = 3;

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  void _next() => _pages.animateToPage((_slide + 1) % _count, duration: const Duration(milliseconds: 250), curve: Curves.easeOut);

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final slides = [(l.welcomeTitle1, l.welcomeBody1), (l.welcomeTitle2, l.welcomeBody2), (l.welcomeTitle3, l.welcomeBody3)];
    return Scaffold(
      backgroundColor: AppColors.dark,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 28, 24, 24),
          child: Column(children: [
            Align(
              alignment: Alignment.centerLeft,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12)),
                child: Image.asset('assets/images/logo.jpg', height: 56, semanticLabel: l.appName),
              ),
            ),
            Expanded(
              child: PageView(
                controller: _pages,
                onPageChanged: (i) => setState(() => _slide = i),
                children: [
                  for (final (title, body) in slides)
                    Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(title, style: displayStyle(36, color: Colors.white, height: 1.05, letterSpacing: -0.02)),
                      const SizedBox(height: 14),
                      Text(body, style: const TextStyle(fontSize: 18, height: 1.45, color: Color(0xFFD5E8E1))),
                    ]),
                ],
              ),
            ),
            Row(children: [
              for (var i = 0; i < _count; i++)
                AnimatedContainer(
                  duration: const Duration(milliseconds: 200),
                  margin: const EdgeInsets.only(right: 8),
                  width: i == _slide ? 28 : 10,
                  height: 6,
                  decoration: BoxDecoration(color: i == _slide ? AppColors.amber : Colors.white.withValues(alpha: 0.4), borderRadius: BorderRadius.circular(3)),
                ),
              const Spacer(),
              OutlinedButton(
                onPressed: _next,
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44), foregroundColor: Colors.white, side: BorderSide(color: Colors.white.withValues(alpha: 0.5), width: 1.5)),
                child: Text(l.next),
              ),
            ]),
            const SizedBox(height: 20),
            FilledButton(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const RegisterScreen())),
              style: FilledButton.styleFrom(backgroundColor: AppColors.amber, foregroundColor: AppColors.text),
              child: Text(l.createAccount),
            ),
            const SizedBox(height: 10),
            OutlinedButton(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const LoginScreen())),
              style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: BorderSide(color: Colors.white.withValues(alpha: 0.6), width: 2)),
              child: Text(l.logIn),
            ),
          ]),
        ),
      ),
    );
  }
}
