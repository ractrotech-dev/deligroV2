// The sign-in expiring at checkout (the website answers 401 to "place order").
// Before: checkout pushed /login while the phone still held the session, the
// router sent /login straight on to next=/checkout, and a second checkout
// opened on top of the first. Uses the app's own redirect rule (appRedirect)
// with stand-in pages, so no screen needs a backend.

import 'dart:async';
import 'dart:convert';

import 'package:deligro_customer/core/customer_features.dart';
import 'package:deligro_customer/features/checkout/checkout_screen.dart';
import 'package:deligro_customer/router.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

String _session() => jsonEncode({
      'access_token': 'a.b.c',
      'token_type': 'bearer',
      'expires_in': 3600,
      'refresh_token': 'r',
      'user': {
        'id': 'u1',
        'aud': 'authenticated',
        'app_metadata': <String, dynamic>{},
        'user_metadata': <String, dynamic>{},
        'created_at': '2026-12-01T00:00:00Z',
      },
    });

class _Refresh extends ChangeNotifier {
  _Refresh(GoTrueClient auth) {
    _sub = auth.onAuthStateChange.listen((_) => notifyListeners(), onError: (_) {});
  }
  late final StreamSubscription<AuthState> _sub;

  @override
  void dispose() {
    _sub.cancel();
    super.dispose();
  }
}

class _Checkout extends StatelessWidget {
  const _Checkout(this.auth);
  final GoTrueClient auth;

  @override
  Widget build(BuildContext context) => Scaffold(
        body: TextButton(
          // What checkout does when "place order" comes back 401.
          onPressed: () => signInAgainFromCheckout(context, auth),
          child: const Text('place order'),
        ),
      );
}

void main() {
  testWidgets('a 401 at checkout signs in again, then back to one checkout', (tester) async {
    final client = SupabaseClient(
      'http://localhost:1',
      'test-key',
      authOptions: const AuthClientOptions(autoRefreshToken: false),
    );
    final auth = client.auth;
    await auth.setInitialSession(_session());
    expect(auth.currentSession, isNotNull);

    final refresh = _Refresh(auth);
    addTearDown(refresh.dispose);
    final router = GoRouter(
      initialLocation: '/',
      refreshListenable: refresh,
      redirect: (_, state) => appRedirect(
        state,
        signedIn: auth.currentSession != null,
        guest: false,
        features: CustomerFeatures.unknown,
      ),
      routes: [
        GoRoute(path: '/', builder: (_, _) => const Scaffold(body: Text('home'))),
        GoRoute(path: '/login', builder: (_, _) => const Scaffold(body: Text('sign in'))),
        GoRoute(path: '/checkout', builder: (_, _) => _Checkout(auth)),
      ],
    );
    addTearDown(router.dispose);
    await tester.pumpWidget(MaterialApp.router(routerConfig: router));

    router.push('/checkout');
    await tester.pumpAndSettle();
    expect(find.byType(_Checkout), findsOneWidget);

    await tester.tap(find.text('place order'));
    await tester.pumpAndSettle();

    // The dead session is gone from the phone, and sign-in shows (not a
    // second checkout).
    expect(auth.currentSession, isNull);
    expect(find.text('sign in'), findsOneWidget);
    expect(find.byType(_Checkout, skipOffstage: false), findsNothing);
    expect(router.routerDelegate.currentConfiguration.uri.toString(), '/login?next=/checkout');

    // Signing in again goes on to checkout: exactly one of it.
    await auth.setInitialSession(_session());
    await tester.pumpAndSettle();
    expect(find.byType(_Checkout, skipOffstage: false), findsOneWidget);
    expect(find.text('sign in'), findsNothing);
  });
}
