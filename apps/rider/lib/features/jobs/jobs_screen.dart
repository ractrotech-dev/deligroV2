import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../models/jobs.dart';
import '../../state/availability.dart';
import '../../state/clock.dart';
import '../../state/delivery.dart';
import '../../state/jobs.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import '../../widgets/entrance.dart';
import '../delivery/active_delivery_screen.dart';
import '../home/availability_actions.dart';
import '../home/availability_card.dart';
import 'offer_card.dart';
import 'offer_errors.dart';
import 'reject_sheet.dart';

/// The Jobs tab's route (`/jobs`); a tap on a push lands here.
const jobsPath = '/jobs';

final jobsRoute = GoRoute(path: jobsPath, builder: (_, _) => const JobsScreen());

/// How often the board is asked again while the tab is showing.
const jobsPollEvery = Duration(seconds: 5);

/// The Jobs tab: what the rider is carrying, or the offers waiting for them.
/// A rider who is carrying an order can take another: new offers sit above the
/// delivery, and so does the switch between the orders they hold.
///
/// The board is asked again every 5 s while this tab is showing and the app is
/// in front, and at once when the rider comes back. Offers count down against
/// the server's clock (the phone's plus the offset the board gave) to the `offerExpiresAt` the board sent; at zero the card
/// turns into "Open to everyone" and the next board decides if it stays.
class JobsScreen extends ConsumerStatefulWidget {
  const JobsScreen({super.key});

  @override
  ConsumerState<JobsScreen> createState() => _JobsScreenState();
}

class _JobsScreenState extends ConsumerState<JobsScreen> with WidgetsBindingObserver {
  Timer? _poll;
  Timer? _clockTick;
  bool _tabShowing = true;
  bool _appInFront = true;

  /// The tab has been laid out once (the first look asks the board at once).
  bool _seen = false;

  /// Offers fade in where they stand. They never slide: the rider may already
  /// be reaching for Accept.
  final _entrance = Entrance(arrivals: true);

  /// The offer an answer is on its way for; the other buttons wait too.
  String? _answering;

  /// The last refusal, in words, until the next action or the rider closes it.
  String? _notice;
  bool _noticeOpensProfile = false;

  /// During a delivery the orders open to everyone are folded away; one held
  /// for this rider never is.
  bool _showOpenOffers = false;

  bool get _running => _tabShowing && _appInFront;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // An indexed stack keeps every tab alive and turns the tickers of those
    // that are not showing off. That is the signal: no polling out of sight.
    final showing = TickerMode.valuesOf(context).enabled;
    final changed = showing != _tabShowing || !_seen;
    _seen = true;
    _tabShowing = showing;
    // Also the first time the tab shows: the board may be from before (another
    // tab built it), and the 5 s tick is too long to wait for.
    if (changed && showing) _board.refresh();
    _sync();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    _clockTick?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final front = state == AppLifecycleState.resumed;
    if (front == _appInFront) return;
    _appInFront = front;
    if (front && _tabShowing) _board.refresh();
    _sync();
  }

  BoardNotifier get _board => ref.read(boardProvider.notifier);

  DateTime get _clockNow => ref.read(clockProvider)();

  /// The server's clock: offers count down against this, not the phone's.
  DateTime get _serverNow => ref.read(serverClockProvider)();

  void _sync() {
    if (_running) {
      _poll ??= Timer.periodic(jobsPollEvery, (_) => _board.refresh());
    } else {
      _poll?.cancel();
      _poll = null;
    }
    _syncTick();
  }

  /// An offer held for this rider with time left: a countdown is showing.
  bool get _counting {
    final now = _serverNow;
    return (ref.read(boardProvider).board?.offers ?? const <RiderOffer>[])
        .any((o) => OfferTiming.of(o, now).held);
  }

  /// The countdown redraws every second, including the one that crosses zero,
  /// and only while one is showing.
  void _syncTick() {
    if (_running && _counting) {
      _clockTick ??= Timer.periodic(const Duration(seconds: 1), (_) {
        if (!mounted) return;
        setState(() {});
        if (!_counting) _stopTick();
      });
    } else {
      _stopTick();
    }
  }

  void _stopTick() {
    _clockTick?.cancel();
    _clockTick = null;
  }

  Future<void> _accept(RiderOffer offer) async {
    if (_answering != null) return;
    setState(() {
      _answering = offer.orderId;
      _notice = null;
    });
    try {
      await _board.accept(offer.orderId);
    } catch (e) {
      if (mounted) {
        setState(() {
          _notice = offerError(e);
          _noticeOpensProfile = offerErrorOpensProfile(e);
        });
      }
    } finally {
      if (mounted) setState(() => _answering = null);
    }
  }

  Future<void> _reject(RiderOffer offer) async {
    if (_answering != null) return;
    final choice = await showRejectSheet(context);
    if (choice == null || !mounted) return;
    setState(() {
      _answering = offer.orderId;
      _notice = null;
    });
    try {
      await _board.reject(offer.orderId, choice.reason.wire, note: choice.note);
    } catch (e) {
      if (mounted) {
        setState(() {
          _notice = offerError(e);
          _noticeOpensProfile = offerErrorOpensProfile(e);
        });
      }
    } finally {
      if (mounted) setState(() => _answering = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(boardProvider, (_, _) => _syncTick());
    final state = ref.watch(boardProvider);
    final board = state.board;
    final finished = ref.watch(finishedDeliveryProvider);
    final offline = phaseOf(ref.watch(availabilityProvider), _clockNow) == RiderPhase.offline;

    final Widget body;
    if (board == null) {
      body = state.loading
          ? const ListSkeleton(key: Key('jobs-loading'), label: 'Loading orders', count: 2, lines: 4)
          : ErrorRetry(error: state.error!, onRetry: () => _board.refresh());
    } else if (board.active != null || finished != null) {
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (board.actives.length > 1)
            _MyOrders(actives: board.actives, shown: board.active?.orderId, onPick: _board.focus),
          if (board.offers.isNotEmpty && !offline) _offersDuringDelivery(board),
          Expanded(
            child: ActiveDeliveryScreen(
              active: board.active,
              finished: finished,
              fromCache: state.fromCache,
              stale: state.stale,
              routingBaseUrl: board.routingBaseUrl,
            ),
          ),
        ],
      );
    } else if (offline) {
      body = _scroll(const _OfflineState());
    } else if (board.offers.isEmpty && board.upcoming.isEmpty) {
      body = _scroll(
        Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (state.stale) const _StaleStrip(),
            const EmptyState(
              icon: Icons.two_wheeler_rounded,
              title: 'No orders right now',
              body: 'Stay online. New orders show up here and ring your phone.',
            ),
          ],
        ),
      );
    } else {
      body = _list(_offerChildren(state, board));
    }

    return Scaffold(
      // Nothing is typed on this page, only in the sheets over it: the keyboard
      // must not squeeze it behind them.
      resizeToAvoidBottomInset: false,
      body: SafeArea(
        bottom: false,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 4),
              child: Text('Jobs', style: Theme.of(context).textTheme.headlineSmall),
            ),
            // Outside the scrolling list: the rider has scrolled to the button
            // they pressed, and the answer must be where they are looking.
            if (_notice != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                child: _Notice(
                  text: _notice!,
                  onClose: () => setState(() => _notice = null),
                  actionLabel: _noticeOpensProfile ? 'Open Profile & documents' : null,
                  onAction: _noticeOpensProfile ? () => context.go('/more/profile/documents') : null,
                ),
              ),
            Expanded(
              child: RefreshIndicator(onRefresh: () => _board.refresh(), child: body),
            ),
          ],
        ),
      ),
    );
  }

  Widget _list(List<Widget> children) {
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
      children: [
        ...children,
      ],
    );
  }

  /// A centred state that can still be pulled to refresh.
  Widget _scroll(Widget child) => CustomScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        slivers: [
          SliverFillRemaining(
            hasScrollBody: false,
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                child,
              ],
            ),
          ),
        ],
      );

  /// New offers over the delivery in hand, in at most two fifths of the screen.
  Widget _offersDuringDelivery(RiderBoard board) {
    final c = context.colors;
    final now = _serverNow;
    final held = [for (final o in board.offers) if (OfferTiming.of(o, now).held) o];
    final open = [for (final o in board.offers) if (!OfferTiming.of(o, now).held) o];
    final rows = [...held, if (_showOpenOffers) ...open];
    return Container(
      key: const Key('offers-during-delivery'),
      margin: const EdgeInsets.fromLTRB(16, 8, 16, 4),
      constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .4),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (i, o) in rows.indexed) ...[
              if (i > 0) const SizedBox(height: 10),
              OfferRow(
                offer: o,
                now: now,
                busy: _answering != null,
                onAccept: () => _accept(o),
                onReject: () => _reject(o),
              ),
            ],
            if (open.isNotEmpty)
              TextButton.icon(
                key: const Key('toggle-open-offers'),
                onPressed: () => setState(() => _showOpenOffers = !_showOpenOffers),
                icon: Icon(_showOpenOffers ? Icons.expand_less_rounded : Icons.expand_more_rounded),
                label: Text(
                  _showOpenOffers
                      ? 'Hide other orders'
                      : open.length == 1
                      ? '1 more order you can take'
                      : '${open.length} more orders you can take',
                  style: TextStyle(color: c.accentInk, fontWeight: FontWeight.w700),
                ),
              ),
          ],
        ),
      ),
    );
  }

  List<Widget> _offerChildren(BoardState state, RiderBoard board) {
    final now = _serverNow;
    final onBreak = phaseOf(ref.read(availabilityProvider), _clockNow) == RiderPhase.onBreak;
    final busy = _answering != null;
    return [
      if (state.stale) const _StaleStrip(),
      if (onBreak) const _BreakStrip(),
      for (var i = 0; i < board.offers.length; i++) ...[
        if (i > 0) const SizedBox(height: 12),
        _entrance.wrap(
          board.offers[i].orderId,
          i,
          i == 0
              ? OfferCard(
                  offer: board.offers[i],
                  now: now,
                  windowSeconds: board.offerWindowSeconds,
                  busy: busy,
                  onAccept: () => _accept(board.offers[i]),
                  onReject: () => _reject(board.offers[i]),
                )
              : OfferRow(
                  offer: board.offers[i],
                  now: now,
                  busy: busy,
                  onAccept: () => _accept(board.offers[i]),
                  onReject: () => _reject(board.offers[i]),
                ),
          rise: 0,
        ),
      ],
      if (board.upcoming.isNotEmpty) ...[
        const SectionTitle('Upcoming pickups', padding: EdgeInsets.fromLTRB(2, 24, 2, 10)),
        for (var i = 0; i < board.upcoming.length; i++) ...[
          if (i > 0) const SizedBox(height: 10),
          UpcomingRow(upcoming: board.upcoming[i]),
        ],
      ],
    ];
  }
}

/// The orders the rider holds, one chip each; the one on screen is marked.
class _MyOrders extends StatelessWidget {
  const _MyOrders({required this.actives, required this.shown, required this.onPick});

  final List<RiderActive> actives;
  final String? shown;
  final ValueChanged<String> onPick;

  static String _leg(RiderActive a) =>
      a.status.index <= RiderDeliveryStatus.arrivedPickup.index ? 'Pick up' : 'Deliver';

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      key: const Key('my-orders'),
      padding: const EdgeInsets.fromLTRB(16, 6, 0, 2),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('You have ${actives.length} orders', style: TextStyle(color: c.muted, fontWeight: FontWeight.w700)),
          // Wraps rather than scrolls: with large text a second order would
          // otherwise sit off the edge, out of sight.
          Padding(
            padding: const EdgeInsets.only(right: 16),
            child: Wrap(
              spacing: 8,
              children: [
                for (final a in actives)
                  ChoiceChip(
                    key: Key('my-order-${a.orderId}'),
                    showCheckmark: false,
                    selected: a.orderId == shown,
                    onSelected: (_) => onPick(a.orderId),
                    tooltip: a.shop.name,
                    label: Text('${_leg(a)} ${a.code}'),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// The last refusal, where the rider is looking, until they close it.
class _Notice extends StatelessWidget {
  const _Notice({required this.text, required this.onClose, this.actionLabel, this.onAction});

  final String text;
  final VoidCallback onClose;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Container(
        key: const Key('jobs-notice'),
        padding: const EdgeInsets.fromLTRB(14, 6, 4, 6),
        decoration: BoxDecoration(color: c.dealSoft, borderRadius: BorderRadius.circular(radiusBlock)),
        child: Row(
          children: [
            Icon(Icons.info_outline_rounded, color: c.deal, size: 22),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Semantics(
                    liveRegion: true,
                    child: Text(text, style: TextStyle(color: c.deal, fontWeight: FontWeight.w700, fontSize: 15, height: 1.3)),
                  ),
                  if (actionLabel != null)
                    TextButton(
                      key: const Key('jobs-notice-action'),
                      style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(48, 48), alignment: Alignment.centerLeft),
                      onPressed: onAction,
                      child: Text(actionLabel!),
                    ),
                ],
              ),
            ),
            IconButton(
              tooltip: 'Dismiss',
              onPressed: onClose,
              icon: Icon(Icons.close_rounded, color: c.deal),
            ),
          ],
        ),
      ),
    );
  }
}

/// The latest ask did not get through; what is on screen may be old.
class _StaleStrip extends StatelessWidget {
  const _StaleStrip();

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Container(
        key: const Key('jobs-stale'),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(color: c.pop, borderRadius: BorderRadius.circular(12)),
        child: Row(
          children: [
            Icon(Icons.cloud_off_rounded, size: 18, color: c.popInk),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                "Can't reach Deligro — showing your last orders",
                style: TextStyle(color: c.popInk, fontWeight: FontWeight.w700, fontSize: 14),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _BreakStrip extends StatelessWidget {
  const _BreakStrip();

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(12)),
        child: Row(
          children: [
            Icon(Icons.pause_circle_rounded, size: 18, color: c.muted),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                "You're on a break. No new orders until you resume.",
                style: TextStyle(color: c.ink, fontWeight: FontWeight.w600, fontSize: 14),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// A rider who is not online gets no orders: say so, and put the switch right
/// here, the same one as on Home.
class _OfflineState extends ConsumerStatefulWidget {
  const _OfflineState();

  @override
  ConsumerState<_OfflineState> createState() => _OfflineStateState();
}

class _OfflineStateState extends ConsumerState<_OfflineState> with AvailabilityActions<_OfflineState> {
  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 72,
            height: 72,
            decoration: BoxDecoration(color: c.surface2, shape: BoxShape.circle),
            child: Icon(Icons.power_settings_new_rounded, size: 34, color: c.muted),
          ),
          const SizedBox(height: 16),
          Semantics(
            liveRegion: true,
            child: Text(
              "You're offline. Switch on to get orders",
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.titleLarge,
            ),
          ),
          const SizedBox(height: 10),
          AvailabilitySwitch(
            online: false,
            busy: busy,
            onChanged: () => run(goOnline),
          ),
        ],
      ),
    );
  }
}
