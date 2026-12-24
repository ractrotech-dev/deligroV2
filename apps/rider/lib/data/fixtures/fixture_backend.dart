import 'dart:io';

import 'package:flutter/foundation.dart';

import '../../core/api.dart';
import '../../models/jobs.dart';
import '../../models/queued_action.dart';
import '../jobs_repository.dart';
import 'fixture_data.dart';

export 'fixture_data.dart' show FixtureData, fixtureCancelledKey;

/// Whether this build serves jobs from fixtures instead of the website: only
/// when started with `--dart-define=FIXTURES=true` **and** not a release build.
/// `kReleaseMode` is a compile-time constant, so in a release build this is a
/// constant false and the code behind it, the fixture data included, is
/// removed from the app. It is used to screenshot the job screens on an emulator
/// without a server and without a rider to hand.
const bool fixturesEnabled = bool.fromEnvironment('FIXTURES') && !kReleaseMode;

/// Which board a fixture session starts with (`--dart-define=FIXTURE_SCENARIO=`),
/// one of [FixtureData.scenarios].
const String fixtureScenario = String.fromEnvironment('FIXTURE_SCENARIO', defaultValue: 'offers');

/// [JobsRepository] over in-memory JSON. Accepting an offer makes it the active
/// delivery, and delivery steps move it along as the server would. Handover
/// codes are retired: as on the server, a `code` is accepted and ignored.
class FixtureJobsRepository implements JobsRepository {
  FixtureJobsRepository._(this._state, this._now);

  /// Throws in a release build, twice over: an assert for debug runs, and a
  /// plain check that is still there with asserts off. [releaseMode] is for
  /// the test that proves the refusal.
  factory FixtureJobsRepository.create({
    String scenario = fixtureScenario,
    DateTime? now,
    @visibleForTesting bool releaseMode = kReleaseMode,
  }) {
    assert(!kReleaseMode, 'the fixture backend must never be built in a release build');
    if (releaseMode) {
      throw StateError('the fixture backend is not available in a release build');
    }
    final at = now ?? DateTime.now();
    return FixtureJobsRepository._(FixtureData.board(scenario, now: at), at);
  }

  Map<String, dynamic> _state;
  final DateTime _now;
  final _seen = <String>{};
  var _raised = 0;

  Map<String, dynamic>? get _active => _state['active'] as Map<String, dynamic>?;

  List<Map<String, dynamic>> get _offers => (_state['offers'] as List).cast<Map<String, dynamic>>();

  List<Map<String, dynamic>> get _upcoming => (_state['upcoming'] as List).cast<Map<String, dynamic>>();

  @override
  Future<RiderBoard> board() async {
    final next = _next;
    // The one in hand is done: the next one the rider took is up.
    if (_active == null && next.isNotEmpty) _state = {..._state, 'active': next.first, 'next': next.sublist(1)};
    return RiderBoard.fromJson({..._state, 'actives': [?_active, ..._next]});
  }

  /// Orders taken while one was in hand.
  List<Map<String, dynamic>> get _next => ((_state['next'] as List?) ?? const []).cast<Map<String, dynamic>>();

  @override
  Future<void> accept(String orderId) async {
    Map<String, dynamic>? offer = _offers.where((o) => o['orderId'] == orderId).firstOrNull;
    offer ??= _upcoming
        .map((u) => u['offer'] as Map<String, dynamic>)
        .where((o) => o['orderId'] == orderId)
        .firstOrNull;
    if (offer == null) throw ApiException(409, 'already_taken');
    final taken = FixtureData.activeFromOffer(offer, now: _now);
    _state = {
      ..._state,
      'offers': _offers.where((o) => o['orderId'] != orderId).toList(),
      'upcoming': _upcoming.where((u) => (u['offer'] as Map)['orderId'] != orderId).toList(),
      if (_active == null) 'active': taken else 'next': [..._next, taken],
    };
  }

  @override
  Future<void> reject(String orderId, String reason, {String? note}) async {
    if (!_offers.any((o) => o['orderId'] == orderId)) throw ApiException(409, 'not_offered');
    _state = {..._state, 'offers': _offers.where((o) => o['orderId'] != orderId).toList()};
  }

  /// Action -> (status it needs, status it leads to, timeline event it writes).
  static const _steps = {
    'arrive_pickup': ('accepted', 'arrived_pickup', 'arrived_pickup'),
    'pickup': ('arrived_pickup', 'picked_up', 'picked_up'),
    'start_trip': ('picked_up', 'on_the_way', 'departed'),
    'arrive_drop': ('on_the_way', 'arrived_drop', 'arrived_drop'),
    'deliver': ('arrived_drop', 'delivered', 'delivered'),
  };

  @override
  Future<ActionOutcome> act(QueuedAction a) async {
    ActionOutcome out(ActionOutcomeKind kind, [String? code]) =>
        ActionOutcome(kind, actionId: a.actionId, orderId: a.orderId, code: code);

    if (_seen.contains(a.actionId)) return out(ActionOutcomeKind.duplicate);
    final active = _active;
    // As the server: a delivery that is over (delivered, failed, cancelled) or
    // not this rider's is `order_not_active` to every step.
    if (active == null ||
        active['orderId'] != a.orderId ||
        _over.contains(active['status']) ||
        _state[fixtureCancelledKey] == true) {
      return out(ActionOutcomeKind.orderGone, 'order_not_active');
    }
    final step = _steps[a.action];
    if (step == null || active['status'] != step.$1) return out(ActionOutcomeKind.rejected, 'bad_state');

    final method = a.method ?? 'code';
    if (a.action == 'pickup') {
      if (method == 'manual' && !_approved(active, 'manual_pickup')) {
        return out(ActionOutcomeKind.rejected, 'manual_not_approved');
      }
    }
    if (a.action == 'deliver') {
      if (method == 'ops_approved' && !_approved(active, 'complete_without_code')) {
        return out(ActionOutcomeKind.rejected, 'bad_state');
      }
      final needsPhoto = method == 'photo' || active['podPhotoRequired'] == true;
      if (needsPhoto && a.photoPath == null) return out(ActionOutcomeKind.rejected, 'photo_required');
    }

    _seen.add(a.actionId);
    _state = {
      ..._state,
      'active': {
        ...active,
        'status': step.$2,
        if (a.action == 'arrive_drop') 'arrivedDropAt': DateTime.now().toUtc().toIso8601String(),
        'timeline': [
          ...(active['timeline'] as List),
          {
            'kind': step.$3,
            'method': a.method,
            'reason': null,
            'at': DateTime.now().toUtc().toIso8601String(),
          },
        ],
      },
    };
    return out(ActionOutcomeKind.applied);
  }

  static const _over = {'delivered', 'failed', 'cancelled'};

  static bool _approved(Map<String, dynamic> active, String kind) => (active['exceptions'] as List)
      .cast<Map<String, dynamic>>()
      .any((e) => e['kind'] == kind && e['status'] == 'approved');

  @override
  Future<String> uploadProof(String orderId, File photo) async =>
      'f2000000-0000-4000-8000-000000000001/f4000000-0000-4000-8000-000000000001.jpg';

  /// Written to the timeline as the server does (`contact_attempt`, method =
  /// who was called), which "customer unreachable" rests on.
  @override
  Future<void> logContact(String orderId, String target) async {
    final active = _active;
    if (active == null || active['orderId'] != orderId) throw ApiException(404, 'not_found');
    _state = {
      ..._state,
      'active': {
        ...active,
        'timeline': [
          ...(active['timeline'] as List),
          {'kind': 'contact_attempt', 'method': target, 'reason': null, 'at': DateTime.now().toUtc().toIso8601String()},
        ],
      },
    };
  }

  @override
  Future<String> raiseException({
    required String orderId,
    required String kind,
    required String reason,
    String? notes,
    String? photoPath,
    double? lat,
    double? lng,
  }) async {
    final active = _active;
    if (active == null || active['orderId'] != orderId) throw ApiException(409, 'not_yours');
    final list = (active['exceptions'] as List).cast<Map<String, dynamic>>();
    if (list.any((e) => e['kind'] == kind && e['status'] == 'pending')) {
      throw ApiException(409, 'duplicate_pending');
    }
    final id = 'f3100000-0000-4000-8000-${(++_raised).toString().padLeft(12, '0')}';
    _state = {
      ..._state,
      'active': {
        ...active,
        'exceptions': [
          ...list,
          {
            'id': id,
            'kind': kind,
            'status': 'pending',
            'reason': reason,
            'decisionNote': null,
            'createdAt': DateTime.now().toUtc().toIso8601String(),
          },
        ],
      },
    };
    return id;
  }
}
