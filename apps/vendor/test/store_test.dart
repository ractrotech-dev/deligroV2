import 'package:deligro_partner/data/store_repository.dart';
import 'package:deligro_partner/features/store/open_close.dart';
import 'package:deligro_partner/features/store/store_screen.dart';
import 'package:deligro_partner/models/store.dart';
import 'package:deligro_partner/state/session.dart';
import 'package:deligro_partner/state/store.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:mocktail/mocktail.dart';

import 'support/fakes.dart';

class MockStoreRepo extends Mock implements StoreRepository {}

Map<String, dynamic> storeJson({
  String status = 'open',
  bool isOpen = true,
  String? closedUntil,
  bool schedule = true,
  List<String> weeklyOff = const ['Tuesday'],
  int busy = 0,
  bool approved = true,
}) => {
  'id': 's1',
  'slug': 'spice-hub',
  'name': 'Spice Hub Restaurant',
  'tagline': 'North Indian & tandoor',
  'description': null,
  'cuisines': ['North Indian', 'Chinese'],
  'imageUrl': null,
  'address': 'Station Road, Bemetara',
  'landmark': 'Near bus stand',
  'pincode': '491335',
  'lat': 21.71,
  'lng': 81.53,
  'openingTime': '10:00',
  'closingTime': '23:00',
  'weeklyOff': weeklyOff,
  'deliveryAvailable': true,
  'selfPickup': false,
  'prepMinutes': null,
  'approved': approved,
  'isOpen': isOpen,
  'shopPhone': schedule ? '+91 98765 43210' : null,
  'closedUntil': closedUntil,
  'status': status,
  'holidays': schedule
      ? [
          {'id': 'h1', 'startsOn': '2026-11-08', 'endsOn': '2026-11-09', 'note': 'Diwali'},
        ]
      : [],
  'pace': {
    'extraMinutes': busy,
    'until': busy > 0 ? DateTime.now().add(const Duration(minutes: 40)).toUtc().toIso8601String() : null,
  },
  'scheduleSupported': schedule,
};

Map<String, dynamic> storeState({Map<String, dynamic>? store, bool canOpenClose = true, bool canEdit = true}) => {
  'store': store ?? storeJson(),
  'defaultPrepMinutes': 20,
  'can': {'edit': canEdit, 'openClose': canOpenClose, 'busy': true},
};

void main() {
  setUpAll(() {
    GoogleFonts.config.allowRuntimeFetching = false;
    registerFallbackValue(<String, Object?>{});
  });

  late MockStoreRepo repo;
  setUp(() => repo = MockStoreRepo());

  Future<void> open(WidgetTester t, Map<String, dynamic> json) async {
    when(repo.load).thenAnswer((_) async => StoreState.fromJson(json));
    await pumpPartner(
      t,
      child: const StoreScreen(),
      overrides: [storeRepoProvider.overrideWithValue(repo), vendorMeProvider.overrideWith(() => FixedMe(fakeMe()))],
    );
    await t.pumpAndSettle();
  }

  test('reads the store answer', () {
    final s = StoreState.fromJson(storeState());
    expect(s.store.takingOrders, isTrue);
    expect(s.store.weeklyOff, ['Tuesday']);
    expect(s.store.holidays.single.note, 'Diwali');
    expect(s.defaultPrepMinutes, 20);
    expect(s.canOpenClose, isTrue);
  });

  test('says why the shop is closed', () {
    StoreInfo s(String status) => StoreInfo.fromJson(storeJson(status: status));
    expect(statusWords(s('open')), 'Open · taking orders');
    expect(statusWords(s('holiday')), 'Closed today · holiday');
    expect(statusWords(s('weekly_off')), 'Closed today · weekly off');
    expect(statusWords(s('outside_hours')), 'Closed now · opens 10:00 AM');
    expect(statusWords(s('closed')), 'Closed · not taking orders');
  });

  testPartner('shows status, hours, holidays and details', (t) async {
    await open(t, storeState());
    expect(find.text('Open · taking orders'), findsOneWidget);
    expect(find.text('10:00 AM – 11:00 PM'), findsOneWidget);
    expect(find.text('Close shop'), findsOneWidget);
    await t.scrollUntilVisible(find.text('Diwali'), 200);
    expect(find.text('Diwali'), findsOneWidget);
    await t.scrollUntilVisible(find.text('+91 98765 43210'), 200);
    expect(find.text('Station Road, Bemetara, Near bus stand, 491335'), findsOneWidget);
  });

  testPartner('closes for an hour', (t) async {
    when(() => repo.setOpen(false, closeForMinutes: 60)).thenAnswer(
      (_) async => StoreInfo.fromJson(storeJson(status: 'temporarily_closed', closedUntil: '2030-01-01T10:00:00Z')),
    );
    await open(t, storeState());
    await t.tap(find.text('Close shop'));
    await t.pumpAndSettle();
    expect(find.text('Until I open it again'), findsOneWidget);
    await t.tap(find.text('For 1 hour'));
    await t.pumpAndSettle();
    verify(() => repo.setOpen(false, closeForMinutes: 60)).called(1);
    expect(find.text('Open shop now'), findsOneWidget);
  });

  test('the next opening is counted by the Indian clock', () {
    final s = StoreInfo.fromJson(storeJson()); // opens 10:00
    expect(minutesToNextOpening(s, DateTime.utc(2026, 12, 23, 14, 30)), 14 * 60); // 8:00 PM IST
    expect(minutesToNextOpening(s, DateTime.utc(2026, 12, 23, 3, 30)), 60); // 9:00 AM IST
    expect(minutesToNextOpening(s, DateTime.utc(2026, 12, 23, 4, 30)), 1440); // 10:00 AM IST
    expect(minutesToNextOpening(StoreInfo.fromJson({...storeJson(), 'openingTime': null}), DateTime.now()), isNull);
  });

  group('the switch in the header', () {
    Future<void> header(WidgetTester t, Map<String, dynamic> json) async {
      when(repo.load).thenAnswer((_) async => StoreState.fromJson(json));
      await pumpPartner(
        t,
        child: Scaffold(appBar: AppBar(actions: const [ShopOpenSwitch()])),
        overrides: [storeRepoProvider.overrideWithValue(repo), vendorMeProvider.overrideWith(() => FixedMe(fakeMe()))],
      );
      await t.pumpAndSettle();
    }

    bool on(WidgetTester t) => t.widget<Switch>(find.byType(Switch)).value;

    testPartner('is on while the shop takes orders, and closes until opening time', (t) async {
      when(() => repo.setOpen(false, closeForMinutes: any(named: 'closeForMinutes'))).thenAnswer(
        (_) async => StoreInfo.fromJson(storeJson(status: 'temporarily_closed', closedUntil: '2030-01-01T10:00:00Z')),
      );
      await header(t, storeState());
      expect(on(t), isTrue);
      await t.tap(find.byType(Switch));
      await t.pumpAndSettle();
      await t.tap(find.text('Until opening time, 10:00 AM'));
      await t.pumpAndSettle();
      final m = verify(() => repo.setOpen(false, closeForMinutes: captureAny(named: 'closeForMinutes'))).captured.single;
      expect(m, inInclusiveRange(1, 1440));
      expect(on(t), isFalse);
    });

    testPartner('dismissing the question leaves the shop open', (t) async {
      await header(t, storeState());
      await t.tap(find.byType(Switch));
      await t.pumpAndSettle();
      await t.tapAt(const Offset(20, 20));
      await t.pumpAndSettle();
      expect(on(t), isTrue);
      verifyNever(() => repo.setOpen(any(), closeForMinutes: any(named: 'closeForMinutes')));
    });

    testPartner('opens a closed shop with one tap', (t) async {
      when(() => repo.setOpen(true)).thenAnswer((_) async => StoreInfo.fromJson(storeJson()));
      await header(t, storeState(store: storeJson(status: 'closed', isOpen: false)));
      expect(on(t), isFalse);
      await t.tap(find.byType(Switch));
      await t.pumpAndSettle();
      expect(on(t), isTrue);
    });

    testPartner('outside its hours it says when the shop opens', (t) async {
      await header(t, storeState(store: storeJson(status: 'outside_hours')));
      expect(on(t), isFalse);
      await t.tap(find.byType(Switch));
      await t.pumpAndSettle();
      expect(find.text('Closed now · opens 10:00 AM'), findsOneWidget);
      verifyNever(() => repo.setOpen(any()));
    });

    testPartner('cannot be used when Deligro holds the switch', (t) async {
      await header(t, storeState(canOpenClose: false));
      await t.tap(find.byType(Switch));
      await t.pumpAndSettle();
      expect(find.text('Deligro controls when this shop opens and closes.'), findsOneWidget);
      verifyNever(() => repo.setOpen(any()));
    });
  });

  testPartner('a shop Deligro switched off has no open button', (t) async {
    await open(t, storeState(store: storeJson(status: 'closed', isOpen: false, approved: false)));
    expect(find.textContaining('Deligro has switched your shop off'), findsOneWidget);
    expect(find.text('Open shop now'), findsNothing);
    verifyNever(() => repo.setOpen(any()));
  });

  testPartner('without 0062 there is no timed close and no holidays', (t) async {
    when(() => repo.setOpen(false))
        .thenAnswer((_) async => StoreInfo.fromJson(storeJson(status: 'closed', isOpen: false, schedule: false)));
    await open(t, storeState(store: storeJson(schedule: false)));
    expect(find.text('Holidays'.toUpperCase()), findsNothing);
    await t.tap(find.text('Close shop'));
    await t.pumpAndSettle();
    expect(find.text('For 1 hour'), findsNothing);
    await t.tap(find.text('Until I open it again'));
    await t.pumpAndSettle();
    verify(() => repo.setOpen(false)).called(1);
  });

  testPartner('a weekly-off chip saves the new set', (t) async {
    when(() => repo.update(any()))
        .thenAnswer((_) async => StoreInfo.fromJson(storeJson(weeklyOff: ['Sunday', 'Tuesday'])));
    await open(t, storeState());
    await t.tap(find.widgetWithText(FilterChip, 'Sun'));
    await t.pumpAndSettle();
    final sent = verify(() => repo.update(captureAny())).captured.single as Map<String, Object?>;
    expect((sent['weeklyOff'] as List).toSet(), {'Tuesday', 'Sunday'});
  });

  testPartner('busy mode adds minutes', (t) async {
    when(() => repo.setBusy(20)).thenAnswer((_) async {});
    await open(t, storeState());
    await t.tap(find.widgetWithText(ChoiceChip, '+20 min'));
    await t.pumpAndSettle();
    verify(() => repo.setBusy(20)).called(1);
  });

  testPartner('when Deligro controls opening, there is no switch', (t) async {
    await open(t, storeState(canOpenClose: false));
    expect(find.text('Close shop'), findsNothing);
    expect(find.text('Deligro controls when this shop opens and closes.'), findsOneWidget);
  });
}
