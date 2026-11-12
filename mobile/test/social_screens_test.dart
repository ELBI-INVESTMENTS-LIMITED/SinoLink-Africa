import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/auth/role.dart';
import 'package:sinolink/core/theme/app_theme.dart';
import 'package:sinolink/features/auth/auth_controller.dart';
import 'package:sinolink/features/chat/chat_screen.dart';
import 'package:sinolink/features/chat/chat_socket.dart';
import 'package:sinolink/features/chat/threads_screen.dart';
import 'package:sinolink/features/notifications/notifications_repository.dart';
import 'package:sinolink/features/notifications/notifications_screen.dart';
import 'package:sinolink/features/orders/review_screen.dart';
import 'package:sinolink/features/requests/requests_repository.dart';
import 'package:sinolink/l10n/app_localizations.dart';

typedef J = Map<String, dynamic>;

class _Server extends Interceptor {
  _Server([this.status = const {}, this.messages = const [], this.block = const {}, this.review = const {}]);
  final J review;
  final Map<String, int> status;
  final List<J> messages;
  final J block;
  final calls = <RequestOptions>[];
  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    calls.add(options);
    final key = '${options.method} ${options.path}';
    final code = status[key] ?? 200;
    final data = options.path.endsWith('/messages') && options.method == 'GET'
        ? {'items': messages}
        : options.path.endsWith('/block') && options.method == 'GET'
            ? block
            : options.path.endsWith('/review') && options.method == 'GET'
                ? review
                : <String, dynamic>{};
    final r = Response(requestOptions: options, statusCode: code, data: data);
    if (code >= 400) {
      handler.reject(DioException(requestOptions: options, response: r, type: DioExceptionType.badResponse));
    } else {
      handler.resolve(r);
    }
  }

  Iterable<RequestOptions> to(String method, String path) => calls.where((c) => c.method == method && c.path == path);
}

Widget _app(Widget home, List<Override> overrides) => ProviderScope(
      overrides: overrides,
      child: MaterialApp(theme: buildTheme(), localizationsDelegates: AppLocalizations.localizationsDelegates, supportedLocales: AppLocalizations.supportedLocales, home: home),
    );

void _phone(WidgetTester tester) {
  tester.view.physicalSize = const Size(900, 2400);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

J _note(String id, String title, {bool read = false, Map<String, dynamic>? data}) =>
    {'id': id, 'title': title, 'body': 'Body of $title', 'category': 'QUOTES', 'readAt': read ? '2026-10-25T10:00:00Z' : null, 'createdAt': DateTime.now().subtract(const Duration(minutes: 10)).toUtc().toIso8601String(), 'data': data};

void main() {
  group('review', () {
    Widget screen(Dio dio) => _app(
          Builder(builder: (c) => Scaffold(body: TextButton(onPressed: () => Navigator.of(c).push(MaterialPageRoute(builder: (_) => const ReviewScreen(orderId: 'o1'))), child: const Text('open')))),
          [dioProvider.overrideWithValue(dio)],
        );
    Future<void> open(WidgetTester tester, Dio dio) async {
      _phone(tester);
      await tester.pumpWidget(screen(dio));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(find.text('Rate this order'), findsOneWidget, reason: 'the review screen is showing');
    }

    testWidgets('no star is chosen to begin with, and a rating is required', (tester) async {
      final server = _Server();
      await open(tester, Dio()..interceptors.add(server));
      expect(find.byIcon(Icons.star_rounded), findsNothing);
      await tester.tap(find.widgetWithText(FilledButton, 'Submit review'));
      await tester.pump();
      expect(find.text('Choose a star rating first.'), findsOneWidget);
      expect(server.calls.where((c) => c.method != 'GET'), isEmpty);
    });

    testWidgets('sends the stars and the comment, then closes', (tester) async {
      final server = _Server();
      await open(tester, Dio()..interceptors.add(server));
      await tester.tap(find.byTooltip('4 stars'));
      await tester.pump();
      expect(find.byIcon(Icons.star_rounded), findsNWidgets(4));
      await tester.enterText(find.byType(TextFormField), 'Good quality, quick answers.');
      await tester.tap(find.widgetWithText(FilledButton, 'Submit review'));
      await tester.pumpAndSettle();
      final sent = server.to('POST', '/orders/o1/review').single;
      expect(sent.data, {'rating': 4, 'comment': 'Good quality, quick answers.'});
      expect(sent.headers.keys.map((k) => k.toLowerCase()), contains('idempotency-key'));
      expect(find.text('Rate this order'), findsNothing, reason: 'closed');
    });

    testWidgets('a rating alone is enough, and a blank comment is not sent', (tester) async {
      final server = _Server();
      await open(tester, Dio()..interceptors.add(server));
      await tester.tap(find.byTooltip('1 star'));
      await tester.enterText(find.byType(TextFormField), '   ');
      await tester.tap(find.widgetWithText(FilledButton, 'Submit review'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/orders/o1/review').single.data, {'rating': 1});
    });

    testWidgets('a buyer whose order used a logistics partner can rate it too, optionally', (tester) async {
      final server = _Server(const {}, const [], const {}, {'logistics': {'used': true, 'mine': null, 'canRate': true}});
      await open(tester, Dio()..interceptors.add(server));
      expect(find.text('Rate the logistics partner that delivered it (optional)'), findsOneWidget);
      await tester.tap(find.byTooltip('5 stars'));
      await tester.tap(find.byTooltip('Logistics: 3 stars'));
      await tester.pump();
      await tester.tap(find.widgetWithText(FilledButton, 'Submit review'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/orders/o1/review').single.data, {'rating': 5, 'logisticsRating': 3});
    });

    testWidgets('no logistics row when none was used, and the carrier rating can be skipped', (tester) async {
      final server = _Server(const {}, const [], const {}, {'logistics': {'used': false, 'mine': null, 'canRate': false}});
      await open(tester, Dio()..interceptors.add(server));
      expect(find.byTooltip('Logistics: 3 stars'), findsNothing);
      final withCarrier = _Server(const {}, const [], const {}, {'logistics': {'used': true, 'mine': null, 'canRate': true}});
      await tester.pumpWidget(const SizedBox());
      await open(tester, Dio()..interceptors.add(withCarrier));
      await tester.tap(find.byTooltip('2 stars'));
      await tester.tap(find.widgetWithText(FilledButton, 'Submit review'));
      await tester.pumpAndSettle();
      expect(withCarrier.to('POST', '/orders/o1/review').single.data, {'rating': 2});
    });

    testWidgets('a refused review keeps the screen and what was entered', (tester) async {
      final server = _Server({'POST /orders/o1/review': 409});
      await open(tester, Dio()..interceptors.add(server));
      await tester.tap(find.byTooltip('5 stars'));
      await tester.enterText(find.byType(TextFormField), 'Great');
      await tester.tap(find.widgetWithText(FilledButton, 'Submit review'));
      await tester.pumpAndSettle();
      expect(find.text('Could not save. Try again.'), findsOneWidget);
      expect(find.text('Rate this order'), findsOneWidget);
      expect(find.text('Great'), findsOneWidget);
    });
  });

  group('notifications', () {
    List<Override> data(List<J> items, Dio dio) => [
          notificationsProvider.overrideWith((ref) async => {'items': items, 'unread': items.where((i) => i['readAt'] == null).length}),
          dioProvider.overrideWithValue(dio),
        ];

    testWidgets('unread items stand out with a New chip, read ones do not', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const NotificationsScreen(role: Role.buyerIndividual), data([_note('1', '3 quotations received'), _note('2', 'Welcome', read: true)], Dio())));
      await tester.pumpAndSettle();
      expect(find.text('3 quotations received'), findsOneWidget);
      expect(find.text('Welcome'), findsOneWidget);
      expect(find.text('New'), findsOneWidget, reason: 'only the unread one');
    });

    testWidgets('opening an unread item marks it read', (tester) async {
      _phone(tester);
      final server = _Server();
      await tester.pumpWidget(_app(const NotificationsScreen(role: Role.buyerIndividual), data([_note('n1', 'Your order has shipped')], Dio()..interceptors.add(server))));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Your order has shipped'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/notifications/n1/read'), hasLength(1));
    });

    testWidgets('an empty list says you are caught up', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const NotificationsScreen(role: Role.buyerIndividual), data([], Dio())));
      await tester.pumpAndSettle();
      expect(find.text('You are all caught up.'), findsOneWidget);
    });
  });

  group('messages', () {
    testWidgets('shows each conversation with its last message and a count of unread ones', (tester) async {
      _phone(tester);
      await tester.pumpWidget(_app(const Scaffold(body: ThreadsScreen()), [
        chatEventsProvider.overrideWith((ref) => const Stream<ChatEvent>.empty()),
        threadsProvider.overrideWith((ref) async => [
              {'id': 't1', 'peerName': 'Shenzhen Brightway Trading', 'requestTitle': 'Lanterns', 'unread': 2, 'lastMessage': {'mine': false, 'body': 'Yes, Type-C chargers are included.'}},
              {'id': 't2', 'peerName': 'Li Wei Sourcing', 'requestTitle': 'Power banks', 'unread': 0, 'lastMessage': {'mine': true, 'body': 'Thanks, I will order 300.'}},
              {'id': 't3', 'peerName': null, 'requestTitle': 'Hair dryers', 'unread': 0, 'lastMessage': null},
            ]),
      ]));
      await tester.pumpAndSettle();
      expect(find.text('Shenzhen Brightway Trading'), findsOneWidget);
      expect(find.text('2'), findsOneWidget, reason: 'unread count');
      expect(find.text('Yes, Type-C chargers are included.'), findsOneWidget);
      expect(find.text('You: Thanks, I will order 300.'), findsOneWidget);
      expect(find.text('Hair dryers'), findsWidgets, reason: 'a conversation with no messages shows its request');
    });

    testWidgets('a buyer\'s messages sit on the right in jade, the provider\'s on the left in white', (tester) async {
      _phone(tester);
      final server = _Server(const {}, [
        {'id': 'm2', 'mine': true, 'body': 'Can you ship in 7 days?', 'attachmentUrl': null},
        {'id': 'm1', 'mine': false, 'body': 'Hello, how can I help?', 'attachmentUrl': null},
      ]);
      await tester.pumpWidget(_app(const ChatScreen(threadId: 't1', title: 'Shenzhen Brightway'), [
        chatEventsProvider.overrideWith((ref) => const Stream<ChatEvent>.empty()),
        dioProvider.overrideWithValue(Dio()..interceptors.add(server)),
      ]));
      await tester.pumpAndSettle();
      Color? fill(String text) {
        final box = tester.widget<Container>(find.ancestor(of: find.text(text), matching: find.byType(Container)).first);
        return (box.decoration as BoxDecoration).color;
      }

      expect(fill('Can you ship in 7 days?'), AppColors.primary);
      expect(fill('Hello, how can I help?'), Colors.white);
      expect(tester.getTopRight(find.text('Can you ship in 7 days?')).dx, greaterThan(tester.getTopLeft(find.text('Hello, how can I help?')).dx));
      expect(find.widgetWithText(FilledButton, 'Send'), findsOneWidget);
      expect(server.to('POST', '/threads/t1/read'), hasLength(1), reason: 'opening marks the conversation read');
    });
  });

  group('blocking and reporting in a conversation', () {
    Future<_Server> open(WidgetTester tester, {J block = const {}}) async {
      _phone(tester);
      final server = _Server(const {}, [
        {'id': 'm1', 'mine': false, 'body': 'Pay me outside the app', 'attachmentUrl': null},
      ], block);
      await tester.pumpWidget(_app(const ChatScreen(threadId: 't1', title: 'Shenzhen Brightway'), [
        chatEventsProvider.overrideWith((ref) => const Stream<ChatEvent>.empty()),
        dioProvider.overrideWithValue(Dio()..interceptors.add(server)),
      ]));
      await tester.pumpAndSettle();
      return server;
    }

    testWidgets('a conversation you blocked cannot be written in, and says why', (tester) async {
      await open(tester, block: {'blockedByMe': true, 'blockedByThem': false});
      expect(find.text('You blocked this person. Unblock to message again.'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Send'), findsNothing);
    });

    testWidgets('when the other person blocked you the box is replaced too', (tester) async {
      await open(tester, block: {'blockedByMe': false, 'blockedByThem': true});
      expect(find.text('You can no longer message this person.'), findsOneWidget);
      expect(find.widgetWithText(FilledButton, 'Send'), findsNothing);
    });

    testWidgets('blocking from the menu asks first, then calls the server', (tester) async {
      final server = await open(tester);
      await tester.tap(find.byType(PopupMenuButton<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Block'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/threads/t1/block'), isEmpty, reason: 'nothing happens until the buyer confirms');
      await tester.tap(find.descendant(of: find.byType(AlertDialog), matching: find.text('Block')));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/threads/t1/block'), hasLength(1));
      expect(find.text('You blocked this person. Unblock to message again.'), findsOneWidget);
    });

    testWidgets('reporting needs a reason, then sends it', (tester) async {
      final server = await open(tester);
      await tester.tap(find.byType(PopupMenuButton<String>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Report'));
      await tester.pumpAndSettle();
      expect(tester.widget<TextButton>(find.widgetWithText(TextButton, 'Send report')).onPressed, isNull);
      await tester.enterText(find.byType(TextField).last, 'Asked me to pay outside the app');
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(TextButton, 'Send report'));
      await tester.pumpAndSettle();
      final sent = server.to('POST', '/threads/t1/report');
      expect(sent, hasLength(1));
      expect(sent.first.data, {'reason': 'Asked me to pay outside the app'});
    });

    testWidgets('long-pressing a message from the other person reports that message', (tester) async {
      final server = await open(tester);
      await tester.longPress(find.text('Pay me outside the app'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).last, 'Wants payment outside');
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(TextButton, 'Send report'));
      await tester.pumpAndSettle();
      expect(server.to('POST', '/threads/t1/report').first.data, {'reason': 'Wants payment outside', 'messageId': 'm1'});
    });
  });
}
