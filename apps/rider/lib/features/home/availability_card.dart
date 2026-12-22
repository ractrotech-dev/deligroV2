import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../core/location_service.dart';
import '../../state/availability.dart';
import '../../state/providers.dart';
import '../../theme/app_theme.dart';
import '../onboarding/location_disclosure_screen.dart';
import 'availability_actions.dart';

/// Whether the rider is taking orders, in one slim row on Home: where the shift
/// stands, the break button while online, and a small switch. The app puts
/// riders online by itself (rider_shell), so this is rarely touched.
class AvailabilityCard extends ConsumerStatefulWidget {
  const AvailabilityCard({super.key});

  @override
  ConsumerState<AvailabilityCard> createState() => _AvailabilityCardState();
}

class _AvailabilityCardState extends ConsumerState<AvailabilityCard>
    with WidgetsBindingObserver, AvailabilityActions<AvailabilityCard> {
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // The chip and the time online follow the clock: a break running out, a
    // fix going stale.
    _tick = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _tick?.cancel();
    super.dispose();
  }

  /// Back from the phone's settings: an online rider who was told their
  /// location is off gets sharing started again if they fixed it.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    if (ref.read(locationGateProvider) == null) return;
    if (!ref.read(availabilityProvider).isOnline) return;
    _resumeSharing();
  }

  Future<void> _resumeSharing({bool prompt = false}) {
    final onDelivery = ref.read(currentMeProvider)?.activeDeliveryId != null;
    return ref
        .read(locationServiceProvider)
        .resume(activeDelivery: onDelivery, prompt: prompt);
  }

  /// The notice's button when the disclosure was never accepted on this phone
  /// (an online rider who signed in here): read it, then start sharing.
  Future<void> _reviewDisclosure() async {
    final accepted = await context.push<bool>(locationDisclosurePath);
    if (accepted != true || !mounted) return;
    if (ref.read(availabilityProvider).isOnline) {
      await _resumeSharing(prompt: true);
    } else {
      await run(goOnline);
    }
  }

  Future<void> _chooseBreak() async {
    final choice = await showModalBottomSheet<({int? minutes})>(
      context: context,
      useRootNavigator: true,
      isScrollControlled: true,
      builder: (_) => const _BreakSheet(),
    );
    if (choice == null || !mounted) return;
    await run(
      () => ref.read(availabilityProvider.notifier).takeBreak(choice.minutes),
    );
  }

  @override
  Widget build(BuildContext context) {
    final a = ref.watch(availabilityProvider);
    // Keeps the location service listening to the rider's status.
    ref.watch(locationServiceProvider);
    final now = DateTime.now();
    final phase = phaseOf(a, now);
    final online = phase != RiderPhase.offline;
    final c = context.colors;
    final notifier = ref.read(availabilityProvider.notifier);
    final issue = ref.watch(locationGateProvider);

    final title = switch (phase) {
      RiderPhase.offline => "You're offline",
      RiderPhase.onBreak => "You're on a break",
      _ => "You're online",
    };
    final since = a.onlineSince;
    final status = switch (phase) {
      RiderPhase.offline => 'Switch on to get orders',
      RiderPhase.onBreak => _breakText(a.breakUntil),
      RiderPhase.stale => 'Waiting for location',
      RiderPhase.online => since == null ? 'You can get orders now' : 'Time online ${_timeOnline(since, now)}',
    };
    final dot = switch (phase) {
      RiderPhase.offline => c.muted,
      RiderPhase.online => c.green,
      _ => c.accent,
    };
    final compact = OutlinedButton.styleFrom(
      minimumSize: const Size(48, 48),
      padding: const EdgeInsets.symmetric(horizontal: 12),
      textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
    );

    return Container(
      padding: const EdgeInsets.fromLTRB(14, 4, 6, 4),
      decoration: BoxDecoration(
        color: c.surface,
        borderRadius: BorderRadius.circular(radiusBlock),
        border: Border.all(color: c.line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 10,
                height: 10,
                decoration: BoxDecoration(color: dot, shape: BoxShape.circle),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Semantics(
                    key: const Key('phase-chip'),
                    liveRegion: true,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
                        ),
                        Text(status, style: TextStyle(color: c.muted, fontSize: 13)),
                      ],
                    ),
                  ),
                ),
              ),
              if (phase == RiderPhase.onBreak)
                OutlinedButton(
                  key: const Key('resume-button'),
                  onPressed: busy ? null : () => run(notifier.resume),
                  style: compact,
                  child: const Text('Resume'),
                )
              else if (online)
                Tooltip(
                  message: 'Take a break',
                  child: OutlinedButton(
                    key: const Key('break-button'),
                    onPressed: busy ? null : _chooseBreak,
                    style: compact,
                    child: const Text('Break'),
                  ),
                ),
              const SizedBox(width: 4),
              AvailabilitySwitch(
                online: online,
                busy: busy,
                onChanged: () => run(online ? goOffline : goOnline),
              ),
            ],
          ),
          if (issue != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(0, 4, 8, 10),
              child: _LocationNotice(
                gate: issue,
                online: online,
                onReview: _reviewDisclosure,
              ),
            ),
        ],
      ),
    );
  }
}

String _breakText(DateTime? until) {
  // Never a date: "until I resume" is stored as a break ending in year 9999.
  if (isUntilResumed(until)) return 'On break · Until you resume';
  final t = until == null ? '' : DateFormat('h:mm a').format(until.toLocal()).toLowerCase();
  return 'On break until $t';
}

String _timeOnline(DateTime since, DateTime now) {
  final minutes = now.difference(since).inMinutes.clamp(0, 24 * 60 * 30);
  final h = minutes ~/ 60;
  return h == 0 ? '$minutes min' : '$h h ${minutes % 60} min';
}

/// Why the rider cannot go online yet (or, online, why no position is going
/// out), and the one button that fixes it.
class _LocationNotice extends ConsumerWidget {
  const _LocationNotice({
    required this.gate,
    required this.online,
    required this.onReview,
  });

  final LocationGate gate;
  final bool online;
  final VoidCallback onReview;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final location = ref.read(locationServiceProvider);
    final off = gate == LocationGate.serviceOff;
    final review = gate == LocationGate.needsDisclosure;
    final message = switch (gate) {
      LocationGate.serviceOff =>
        online
            ? 'Location is switched off on your phone, so Deligro ops cannot see you. Switch it on.'
            : 'Location is switched off on your phone. Switch it on to go online.',
      LocationGate.needsDisclosure =>
        'Read how Deligro uses your location, then continue.',
      _ => 'Deligro needs your location to send you orders.',
    };
    return Container(
      key: const Key('location-notice'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: c.accentSoft,
        borderRadius: BorderRadius.circular(radiusBlock),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(Icons.location_off_rounded, color: c.accentInk, size: 22),
              const SizedBox(width: 10),
              Expanded(
                child: Semantics(
                  liveRegion: true,
                  child: Text(
                    message,
                    style: TextStyle(
                      color: c.accentInk,
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      height: 1.35,
                    ),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          OutlinedButton(
            key: Key(
              review
                  ? 'review-disclosure'
                  : off
                  ? 'turn-on-location'
                  : 'open-settings',
            ),
            onPressed: () => review
                ? onReview()
                : off
                ? location.openLocationSettings()
                : location.openAppSettings(),
            child: Text(
              review
                  ? 'Review'
                  : off
                  ? 'Turn on location'
                  : 'Open settings',
            ),
          ),
        ],
      ),
    );
  }
}

/// The small on/off switch, with a spinner in its place while an answer is on
/// its way.
class AvailabilitySwitch extends StatelessWidget {
  const AvailabilitySwitch({
    super.key,
    required this.online,
    required this.busy,
    required this.onChanged,
  });

  final bool online;
  final bool busy;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Semantics(
      label: online ? 'Go offline' : 'Go online',
      child: SizedBox(
        key: const Key('availability-switch'),
        width: 60,
        height: 48,
        child: busy
            ? Center(
                child: SizedBox(
                  width: 20,
                  height: 20,
                  child: CircularProgressIndicator(strokeWidth: 2.5, color: c.green),
                ),
              )
            : Switch(
                value: online,
                onChanged: (_) => onChanged(),
                activeThumbColor: c.onGreen,
                activeTrackColor: c.green,
              ),
      ),
    );
  }
}

class _BreakSheet extends StatelessWidget {
  const _BreakSheet();

  @override
  Widget build(BuildContext context) {
    final options = <(String, int?, String)>[
      ('break-15', 15, '15 minutes'),
      ('break-30', 30, '30 minutes'),
      ('break-60', 60, '1 hour'),
      (
        'break-until-resume',
        null,
        'Until I resume',
      ),
    ];
    return SafeArea(
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 0, 24, 8),
              child: Text(
                'Take a break for',
                style: Theme.of(context).textTheme.titleLarge,
              ),
            ),
            for (final (key, minutes, label) in options)
              ListTile(
                key: Key(key),
                minTileHeight: 60,
                contentPadding: const EdgeInsets.symmetric(horizontal: 24),
                leading: Icon(
                  minutes == null
                      ? Icons.all_inclusive_rounded
                      : Icons.schedule_rounded,
                ),
                title: Text(
                  label,
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                onTap: () => Navigator.pop(context, (minutes: minutes)),
              ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
  }
}
