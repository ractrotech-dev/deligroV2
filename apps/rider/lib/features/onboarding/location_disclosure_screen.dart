import 'package:deligro_privacy/deligro_privacy.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/location_service.dart';
import '../../state/prefs.dart';
import '../../state/privacy.dart';
import '../../theme/app_theme.dart';

/// Where the disclosure lives. Going online pushes it and waits for a bool
/// (true = Continue); Settings opens it with `?read=1`, to read only.
const locationDisclosurePath = '/location-disclosure';
const locationDisclosureReadPath = '$locationDisclosurePath?read=1';

final locationDisclosureRoute = GoRoute(
  path: locationDisclosurePath,
  builder: (_, state) => LocationDisclosureScreen(
    decision: state.uri.queryParameters['read'] != '1',
  ),
);

/// The words are the registry's (src/lib/privacy/permissions.ts), so this screen,
/// the website and the Privacy screen cannot say different things.
final _item = riderPrivacy.permission(riderLocationPermission);

final _points = <(IconData, String, String)>[
  (Icons.my_location_rounded, 'What we collect', _item.collected),
  (Icons.schedule_rounded, 'When', _item.when),
  (Icons.local_offer_outlined, 'Why', _item.why),
  (Icons.visibility_outlined, 'Who sees it', _item.sent),
  (Icons.history_rounded, 'How long it is kept', _item.kept),
  (Icons.block_rounded, 'If you say no', _item.ifDenied),
  (Icons.power_settings_new_rounded, 'How to stop', _item.revoke),
];

/// The prominent disclosure Google Play asks for before the app reads
/// location: what, when, why, who, how long and how to stop, in plain words, shown
/// before the system permission prompt. It is the explanation, so the shared sheet
/// is not shown for location. [decision] is the going-online version
/// (Continue / Not now); without it the screen is just there to read.
class LocationDisclosureScreen extends ConsumerStatefulWidget {
  const LocationDisclosureScreen({super.key, this.decision = true});

  final bool decision;

  @override
  ConsumerState<LocationDisclosureScreen> createState() => _LocationDisclosureScreenState();
}

class _LocationDisclosureScreenState extends ConsumerState<LocationDisclosureScreen> {
  PermissionGate get _gate => ref.read(permissionGateProvider);

  @override
  void initState() {
    super.initState();
    if (widget.decision) _gate.record(riderLocationPermission, 'explained');
  }

  Future<void> _continue() async {
    await ref.read(prefsProvider).setBool(locationDisclosureKey, true);
    await ref.read(prefsProvider).setBool(autoOnlineDisclosureKey, true);
    // Allowed on this phone before: no prompt will follow, so this is the yes to the new words.
    if (await _gate.state(riderLocationPermission) == DeviceState.granted) {
      _gate.record(riderLocationPermission, 'granted');
    }
    if (mounted) context.pop(true);
  }

  void _notNow() {
    _gate.record(riderLocationPermission, 'not_now');
    context.pop(false);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Scaffold(
      appBar: AppBar(title: const Text('Your location')),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 4, 20, 16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      _item.title,
                      style: Theme.of(context).textTheme.headlineSmall,
                    ),
                    const SizedBox(height: 10),
                    const Text(
                      'Deligro Rider collects your location to offer you orders nearby, to let a '
                      'customer follow their delivery and to tell the shop when you arrive, even when the app is closed or not in use.',
                      style: TextStyle(fontSize: 16, height: 1.4, fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 18),
                    for (final (icon, title, body) in _points) ...[
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Container(
                            width: 40,
                            height: 40,
                            decoration: BoxDecoration(
                              color: c.accentSoft,
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Icon(icon, color: c.accentInk, size: 22),
                          ),
                          const SizedBox(width: 14),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  title,
                                  style: Theme.of(context).textTheme.titleMedium,
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  body,
                                  style: TextStyle(
                                    color: c.muted,
                                    fontSize: 15,
                                    height: 1.4,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 18),
                    ],
                  ],
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: widget.decision
                    ? [
                        FilledButton(
                          key: const Key('disclosure-continue'),
                          onPressed: _continue,
                          child: const Text('Continue'),
                        ),
                        const SizedBox(height: 8),
                        TextButton(
                          key: const Key('disclosure-not-now'),
                          onPressed: _notNow,
                          style: TextButton.styleFrom(
                            minimumSize: const Size.fromHeight(48),
                          ),
                          child: const Text('Not now'),
                        ),
                      ]
                    : [
                        OutlinedButton(
                          key: const Key('disclosure-close'),
                          onPressed: () => context.pop(),
                          child: const Text('Close'),
                        ),
                      ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
