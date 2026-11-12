import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'core/theme/app_theme.dart';
import 'core/ui_locale.dart';
import 'features/auth/auth_controller.dart';
import 'features/auth/welcome_screen.dart';
import 'features/notifications/unread_refresh.dart';
import 'features/profile/profile_repository.dart';
import 'features/shell/role_shell.dart';
import 'l10n/app_localizations.dart';

class SinoLinkApp extends ConsumerWidget {
  const SinoLinkApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authProvider);
    ref.watch(unreadRefreshProvider); // keeps the bell current while the app is open
    // The signed-in role picks the view. go_router with deep links arrives with the first feature screens.
    final Widget home = auth.loading
        ? const Scaffold(body: Center(child: CircularProgressIndicator()))
        : auth.role == null
            ? const WelcomeScreen()
            : RoleShell(key: ValueKey(auth.role), role: auth.role!);

    // A provider who chose Chinese gets it everywhere; everyone else follows the device.
    // Signed in, a provider's saved preference decides. Before that, the language chosen on the welcome screen (partner app).
    final signedInZh = ref.watch(profileProvider).valueOrNull?['locale'] == 'zh' && (auth.role?.allowsChinese ?? false);
    final chosen = ref.watch(uiLocaleProvider);
    final locale = auth.role != null ? (signedInZh ? const Locale('zh') : null) : (ref.watch(appFlavorProvider) == 'partner' ? chosen : null);

    return MaterialApp(
      debugShowCheckedModeBanner: false,
      locale: locale,
      onGenerateTitle: (c) => AppLocalizations.of(c).appName,
      theme: buildTheme(),
      localizationsDelegates: const [
        AppLocalizations.delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      supportedLocales: AppLocalizations.supportedLocales,
      home: home,
    );
  }
}
