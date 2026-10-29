import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/core/theme/widgets.dart';
import 'package:sinolink/features/quotes/my_quotes_screen.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

typedef J = Map<String, dynamic>;

J _q(String id, String title, String status, {int version = 2, List<J> feedback = const []}) => {
      'id': id,
      'status': status,
      'currentVersion': version,
      'request': {'id': 'r-$id', 'title': title, 'status': 'OPEN'},
      'versions': [
        {'version': version, 'currency': 'USD', 'totalMinor': '12360'}
      ],
      'feedback': feedback,
    };

J _ask(int version, String comment) => {'kind': 'CHANGES_REQUESTED', 'version': version, 'comment': comment};
J _decline(int version, String comment) => {'kind': 'REJECTION', 'version': version, 'comment': comment};

void main() {
  group('what the buyer said still matters', () {
    test('an open change request counts only for the version the buyer read, on an open quotation', () {
      expect(buyerFeedback(_q('a', 't', 'SUBMITTED', feedback: [_ask(2, 'Add inspection')]))?.comment, 'Add inspection');
      expect(buyerFeedback(_q('a', 't', 'SUBMITTED', version: 3, feedback: [_ask(2, 'Add inspection')])), isNull, reason: 'answered by a newer version');
      expect(buyerFeedback(_q('a', 't', 'WITHDRAWN', feedback: [_ask(2, 'Add inspection')])), isNull);
    });
    test('the reason for a rejection is shown only once it was rejected', () {
      expect(buyerFeedback(_q('a', 't', 'REJECTED', feedback: [_decline(2, 'Too slow')]))?.kind, 'REJECTION');
      expect(buyerFeedback(_q('a', 't', 'SUBMITTED', feedback: [_decline(2, 'Too slow')])), isNull);
    });
    test('no comment, no banner', () {
      expect(buyerFeedback(_q('a', 't', 'SUBMITTED')), isNull);
    });
    test('status tones', () {
      expect(quoteTone('SUBMITTED'), Tone.info);
      expect(quoteTone('ACCEPTED'), Tone.ok);
      expect(quoteTone('REJECTED'), Tone.bad);
      expect(quoteTone('WITHDRAWN'), Tone.mute);
    });
  });

  testWidgets('the provider sees each quotation with the buyer\'s comment and what they can do about it', (tester) async {
    tester.view.physicalSize = const Size(900, 3200);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ProviderScope(
      overrides: [
        myQuotationsProvider.overrideWith((ref) async => [
              _q('1', 'Solar panels', 'SUBMITTED', feedback: [_ask(2, 'Please include inspection')]),
              _q('2', 'Lanterns', 'REJECTED', feedback: [_decline(1, 'Lead time is too long')]),
              _q('3', 'Power banks', 'SUBMITTED'),
              _q('4', 'Kettles', 'ACCEPTED'),
            ]),
        currenciesProvider.overrideWith((ref) async => [
              {'code': 'USD', 'name': 'Dollar', 'minorUnit': 2}
            ]),
      ],
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: const Scaffold(body: MyQuotesScreen())),
    ));
    await tester.pumpAndSettle();
    expect(find.text('The buyer asked for changes: Please include inspection'), findsOneWidget);
    expect(find.text('The buyer declined this quotation: Lead time is too long'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Revise quotation'), findsOneWidget, reason: 'only where changes were asked for');
    expect(find.widgetWithText(OutlinedButton, 'Withdraw'), findsNWidgets(2), reason: 'open quotations can be withdrawn');
    expect(find.text('Solar panels'), findsOneWidget);
    expect(find.text('Kettles'), findsOneWidget);
    expect(find.text('Accepted'), findsOneWidget);
  });
}
