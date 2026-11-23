import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/orders/dispute_screen.dart';
import 'package:sinolink/l10n/app_localizations.dart';

class _Server extends Interceptor {
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    handler.resolve(Response(requestOptions: options, statusCode: 200, data: <String, dynamic>{'id': 'resp1'}));
  }
}

Map<String, dynamic> _dispute({String status = 'OPEN', String? outcome, List<Map<String, dynamic>> responses = const []}) => {
      'id': 'd1',
      'orderId': 'o1',
      'status': status,
      'category': 'DAMAGED_IN_TRANSIT',
      'reason': 'Arrived damaged: three lanterns were cracked.',
      'openedBy': 'BUYER',
      'you': 'PROVIDER',
      'outcome': outcome,
      'createdAt': '2026-10-28T10:00:00.000Z',
      'responses': responses,
    };

Widget _app(Map<String, dynamic> dispute, Dio dio) => ProviderScope(
      overrides: [
        disputeProvider('o1').overrideWith((ref) async => dispute),
        dioProvider.overrideWithValue(dio),
      ],
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: const DisputeScreen(orderId: 'o1')),
    );

void _phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(900, 3000);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

void main() {
  testWidgets('shows what was raised, who said what, and a form while the dispute is open', (tester) async {
    _phone(tester);
    final responses = [
      {'id': 'r1', 'from': 'PROVIDER', 'body': 'We packed them in a sealed box.', 'photos': <String>[], 'createdAt': '2026-10-28T12:00:00.000Z'},
      {'id': 'r2', 'from': 'BUYER', 'body': 'The box arrived crushed.', 'photos': <String>[], 'createdAt': '2026-10-28T13:00:00.000Z'},
    ];
    await tester.pumpWidget(_app(_dispute(responses: responses), Dio()));
    await tester.pumpAndSettle();
    expect(find.text('ARRIVED DAMAGED'), findsOneWidget);
    expect(find.text('Raised by the buyer'), findsOneWidget);
    expect(find.text('We packed them in a sealed box.'), findsOneWidget);
    expect(find.textContaining('You ·'), findsOneWidget, reason: 'the provider sees their own words as "You"');
    expect(find.textContaining('Buyer ·'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Send response'), findsOneWidget);
  });

  testWidgets('a short response is refused before anything is sent', (tester) async {
    _phone(tester);
    final server = _Server();
    await tester.pumpWidget(_app(_dispute(), Dio()..interceptors.add(server)));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), 'No');
    await tester.tap(find.widgetWithText(FilledButton, 'Send response'));
    await tester.pump();
    expect(find.text('Add a little more detail.'), findsOneWidget);
    expect(server.calls, isEmpty);
  });

  testWidgets('sends the response to the dispute', (tester) async {
    _phone(tester);
    final server = _Server();
    await tester.pumpWidget(_app(_dispute(), Dio()..interceptors.add(server)));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), 'Tracking shows it was delivered intact.');
    await tester.tap(find.widgetWithText(FilledButton, 'Send response'));
    await tester.pumpAndSettle();
    final sent = server.calls.single;
    expect(sent.path, '/disputes/d1/respond');
    expect(sent.data, {'body': 'Tracking shows it was delivered intact.'});
  });

  testWidgets('a dispute under review still takes responses and says so', (tester) async {
    _phone(tester);
    await tester.pumpWidget(_app(_dispute(status: 'UNDER_REVIEW'), Dio()));
    await tester.pumpAndSettle();
    expect(find.text('Our team is reviewing this dispute.'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Send response'), findsOneWidget);
  });

  testWidgets('when the team asks for information, the question is shown above the form', (tester) async {
    _phone(tester);
    await tester.pumpWidget(_app({..._dispute(status: 'AWAITING_INFO'), 'infoRequest': 'Please send the courier receipt'}, Dio()));
    await tester.pumpAndSettle();
    expect(find.text('Our team needs more information: Please send the courier receipt'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Send response'), findsOneWidget);
  });

  testWidgets('a split decision says how the money was divided', (tester) async {
    _phone(tester);
    await tester.pumpWidget(_app({..._dispute(status: 'RESOLVED', outcome: 'SPLIT'), 'buyerPercent': 40}, Dio()));
    await tester.pumpAndSettle();
    expect(find.text('Decision: the payment was split. 40% went back to the buyer and 60% to the provider.'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Send response'), findsNothing);
  });

  testWidgets('a closed dispute takes no more responses', (tester) async {
    _phone(tester);
    await tester.pumpWidget(_app(_dispute(status: 'CLOSED', outcome: 'RELEASE'), Dio()));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(FilledButton, 'Send response'), findsNothing);
  });

  testWidgets('a resolved dispute shows the decision and no form', (tester) async {
    _phone(tester);
    await tester.pumpWidget(_app(_dispute(status: 'RESOLVED', outcome: 'REFUND'), Dio()));
    await tester.pumpAndSettle();
    expect(find.text('Decision: the payment was refunded to the buyer.'), findsOneWidget);
    expect(find.text('This dispute is closed. No more responses can be added.'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Send response'), findsNothing);
  });
}
