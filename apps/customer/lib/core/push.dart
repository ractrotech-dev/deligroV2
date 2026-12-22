import 'package:deligro_privacy/deligro_privacy.dart';
import 'package:flutter/foundation.dart';
import 'package:go_router/go_router.dart';
import 'package:onesignal_flutter/onesignal_flutter.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../config/env.dart';
import '../data/account_repository.dart';

/// Order pushes through OneSignal, targeted by `external_id = profile id`
/// (src/lib/notifications/onesignal.ts). A no-op when no app id is built in.
class PushService {
  PushService(this._auth, this._account, this._router);

  final GoTrueClient _auth;
  final AccountRepository _account;
  final GoRouter _router;
  String? _registeredFor;

  Future<void> start() async {
    if (Env.oneSignalAppId.isEmpty) return;
    try {
      final ready = startPush(Env.oneSignalAppId);
      OneSignal.Notifications.addClickListener((event) {
        final path = pushPathFrom(
          event.notification.launchUrl,
          event.notification.additionalData,
        );
        // Anything else just opens the app where it was: never an error page.
        if (path != null) _router.push(path);
      });
      OneSignal.User.pushSubscription.addObserver((_) => _register());
      // Allowed later, from a screen that explained why (PermissionGate).
      OneSignal.Notifications.addPermissionObserver((_) => _register());
      _auth.onAuthStateChange.listen((s) {
        if (s.event == AuthChangeEvent.signedOut) {
          _registeredFor = null;
          OneSignal.logout();
        } else if (s.session != null) {
          _register();
        }
      });
      await ready;
      await _register();
    } catch (e) {
      debugPrint('push: $e');
    }
  }

  Future<void> _register() async {
    final uid = _auth.currentUser?.id;
    // Never asked for here: a phone that may not show notifications is not registered.
    if (uid == null || !pushAllowed) return;
    try {
      if (_registeredFor != uid) {
        // Awaited: the server checks the subscription is logged in as this account
        // before it releases the id from anyone else (2026-10-28 audit).
        await OneSignal.login(uid);
      }
      final id = OneSignal.User.pushSubscription.id;
      if (id == null || id.length < 8) return;
      await _account.registerPush(id);
      _registeredFor = uid;
    } catch (e) {
      debugPrint('push register: $e');
    }
  }
}

/// Where a tapped push goes: its order, or the help page for a support reply
/// (the server's link for a customer's ticket is `/support`). Nothing else is
/// honoured: an old link, a campaign page the app does not have or a link to
/// another site comes back null and the tap only opens the app.
String? pushPathFrom(String? launchUrl, Map<String, dynamic>? data) {
  final order = orderPathFrom(launchUrl, data);
  if (order != null) return order;
  for (final raw in [launchUrl, data?['url'], data?['path']]) {
    if (raw is! String || raw.isEmpty) continue;
    final uri = Uri.tryParse(raw);
    if (uri == null || (uri.hasScheme && !_isDeligro(uri))) continue;
    if (uri.path == '/support' || uri.path == '/profile/help') return '/profile/help';
  }
  return null;
}

bool _isDeligro(Uri uri) => (uri.scheme == 'https' || uri.scheme == 'http') && uri.host == Uri.parse(Env.siteUrl).host;

/// Customer pushes carry `url: /orders/<id>` — absolute or relative. Only
/// order links are honoured, so a push can't steer the app anywhere else.
String? orderPathFrom(String? launchUrl, Map<String, dynamic>? data) {
  for (final raw in [launchUrl, data?['url'], data?['path']]) {
    if (raw is! String || raw.isEmpty) continue;
    final path = Uri.tryParse(raw)?.path ?? raw;
    final m = RegExp(r'^/orders/([0-9a-fA-F-]{8,})$').firstMatch(path);
    if (m != null) return '/orders/${m.group(1)}';
  }
  return null;
}
