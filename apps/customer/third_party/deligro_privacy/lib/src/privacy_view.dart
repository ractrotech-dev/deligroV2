import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:share_plus/share_plus.dart';

import 'disclosure_points.dart';
import 'gate.dart';
import 'permission_step.dart';
import 'privacy_api.dart';
import 'registry.g.dart';
import 'types.dart';

/// Hands the person's own copy of their information to the phone's share sheet.
typedef SaveExport = Future<void> Function(String fileName, String json);

Future<void> _shareExport(String fileName, String json) => SharePlus.instance.share(
  ShareParams(
    files: [XFile.fromData(Uint8List.fromList(utf8.encode(json)), mimeType: 'application/json', name: fileName)],
    fileNameOverrides: [fileName],
  ),
);

/// The body of every app's Privacy screen: what may be asked and why, the person's own choices,
/// who receives what, a copy of it, and closing the account. The words come from the website's
/// registry, so the explanation before a permission and this screen can't differ.
class PrivacyView extends StatelessWidget {
  const PrivacyView({
    super.key,
    required this.gate,
    required this.api,
    required this.signedIn,
    required this.openPage,
    this.extra = const [],
    this.saveExport = _shareExport,
  });

  final PermissionGate gate;
  final PrivacyApi api;

  /// Signed out there are no choices and no account to show.
  final bool signedIn;

  /// Opens a page of the website, such as `/privacy#kept`.
  final void Function(String path) openPage;

  /// The app's own [PrivacySection]s, above "Your information".
  final List<Widget> extra;
  final SaveExport saveExport;

  @override
  Widget build(BuildContext context) {
    final registry = gate.registry;
    final customer = registry.role == 'customer';
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 32),
      child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4),
          child: Text(privacyPromise, style: TextStyle(height: 1.45, fontSize: 14, color: privacyMuted(context))),
        ),
        const _Head('Permissions'),
        PermissionList(gate: gate),
        const SizedBox(height: 8),
        _Group(children: [_Never()]),
        if (signedIn && registry.consents.any((c) => c.inUse)) ...[
          const _Head('Your choices'),
          ConsentSwitches(api: api, registry: registry),
        ],
        const _Head('Who receives your information'),
        if (customer) _Note(orderSharing),
        _Group(
          children: [
            _Recipients(title: 'People in the order', rows: registry.people),
            _Recipients(title: 'Companies that work for Deligro', rows: registry.companies),
          ],
        ),
        if (customer) ...[
          const _Head('Payments'),
          _Group(
            children: [
              Padding(
                padding: const EdgeInsets.all(16),
                child: Text(paymentPrivacy, style: TextStyle(fontSize: 13.5, height: 1.45, color: privacyMuted(context))),
              ),
            ],
          ),
        ],
        const _Head('More'),
        _Group(
          children: [
            ListTile(
              key: const Key('privacy-kept'),
              title: const Text('How long we keep things'),
              trailing: const Icon(Icons.open_in_new_rounded, size: 18),
              onTap: () => openPage('/privacy#kept'),
            ),
            ListTile(
              key: const Key('privacy-page'),
              title: const Text('How Deligro uses information'),
              subtitle: const Text('The whole text, for everyone who uses Deligro'),
              trailing: const Icon(Icons.open_in_new_rounded, size: 18),
              onTap: () => openPage('/privacy'),
            ),
          ],
        ),
        ...extra,
        if (signedIn) ...[
          const _Head('Your information'),
          AccountData(api: api, customer: customer, saveExport: saveExport),
        ],
      ],
      ),
    );
  }
}

class _Head extends StatelessWidget {
  const _Head(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(4, 24, 4, 8),
    child: Semantics(
      header: true,
      child: Text(text, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
    ),
  );
}

/// A titled box of rows, for what only one app has to say.
class PrivacySection extends StatelessWidget {
  const PrivacySection({super.key, required this.title, required this.children});

  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [_Head(title), _Group(children: children)],
  );
}

class _Note extends StatelessWidget {
  const _Note(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
    child: Text(text, style: TextStyle(fontSize: 13, height: 1.45, color: privacyMuted(context))),
  );
}

/// Rows in one rounded box, in the app's own colours.
class _Group extends StatelessWidget {
  const _Group({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Material(
      color: scheme.surface,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: scheme.outline),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (i, child) in children.indexed) ...[
            if (i > 0) Divider(height: 1, thickness: 1, color: scheme.outline),
            child,
          ],
        ],
      ),
    );
  }
}

class _Fold extends StatelessWidget {
  const _Fold({super.key, required this.title, this.subtitle, required this.children});

  final String title;
  final String? subtitle;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => ExpansionTile(
    shape: const Border(),
    collapsedShape: const Border(),
    tilePadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 2),
    childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
    expandedCrossAxisAlignment: CrossAxisAlignment.stretch,
    title: Text(title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
    subtitle: subtitle == null
        ? null
        : Text(subtitle!, style: TextStyle(fontSize: 13, color: privacyMuted(context))),
    children: children,
  );
}

const _stateLabel = {
  DeviceState.granted: 'On',
  DeviceState.denied: 'Off',
  DeviceState.prompt: 'Off',
  DeviceState.unsupported: 'Not on this phone',
};

/// Every permission this app may use: what the phone says now, the whole explanation, and a way
/// to turn it on or off. Read again whenever the app comes back, because it is changed in the
/// phone's settings.
class PermissionList extends StatefulWidget {
  const PermissionList({super.key, required this.gate});

  final PermissionGate gate;

  @override
  State<PermissionList> createState() => _PermissionListState();
}

class _PermissionListState extends State<PermissionList> {
  late final AppLifecycleListener _life;
  Map<String, DeviceState> _states = const {};

  @override
  void initState() {
    super.initState();
    _life = AppLifecycleListener(onResume: _read);
    widget.gate.changes.addListener(_read);
    _read();
  }

  @override
  void dispose() {
    widget.gate.changes.removeListener(_read);
    _life.dispose();
    super.dispose();
  }

  Future<void> _read() async {
    final next = <String, DeviceState>{};
    for (final p in widget.gate.registry.permissions.where((p) => p.asksThePhone)) {
      next[p.id] = await widget.gate.state(p.id);
    }
    if (mounted) setState(() => _states = next);
  }

  @override
  Widget build(BuildContext context) => _Group(
    children: [
      for (final p in widget.gate.registry.permissions)
        _Fold(
          key: Key('privacy-permission-${p.id}'),
          title: p.feature,
          subtitle: [
            if (p.asksThePhone) _stateLabel[_states[p.id]] ?? 'Checking…' else 'Only the files you choose',
            if (p.isOptional) 'Optional',
          ].join(' · '),
          children: [
            Text(p.summary, style: const TextStyle(fontSize: 14, height: 1.45)),
            const SizedBox(height: 12),
            DisclosurePoints(item: p),
            if (p.asksThePhone) ..._action(p),
          ],
        ),
    ],
  );

  List<Widget> _action(PrivacyPermission p) => switch (_states[p.id]) {
    DeviceState.granted => [
      OutlinedButton(
        key: Key('privacy-manage-${p.id}'),
        onPressed: widget.gate.device.openSettings,
        child: const Text("Change in the phone's settings"),
      ),
    ],
    DeviceState.prompt || DeviceState.denied => [
      FilledButton(
        key: Key('privacy-enable-${p.id}'),
        // The whole explanation is right above this button.
        onPressed: () async {
          await widget.gate.ask(context, p.id, explainedHere: true);
          await _read();
        },
        child: const Text('Enable'),
      ),
    ],
    DeviceState.unsupported || null => const [],
  };
}

class _Never extends StatelessWidget {
  @override
  Widget build(BuildContext context) => _Fold(
    key: const Key('privacy-never'),
    title: 'What this app never asks for',
    children: [
      for (final n in neverRequested) ...[
        Text(n.label, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700)),
        Text(n.why, style: TextStyle(fontSize: 13, height: 1.45, color: privacyMuted(context))),
        const SizedBox(height: 10),
      ],
    ],
  );
}

class _Recipients extends StatelessWidget {
  const _Recipients({required this.title, required this.rows});

  final String title;
  final List<PrivacyRecipient> rows;

  @override
  Widget build(BuildContext context) => _Fold(
    title: title,
    children: [
      for (final r in rows) ...[
        Text(r.name, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700)),
        Text(
          '${r.does}. Receives: ${r.receives}.',
          style: TextStyle(fontSize: 13, height: 1.45, color: privacyMuted(context)),
        ),
        const SizedBox(height: 10),
      ],
    ],
  );
}

const _noAnswer = "Couldn't reach Deligro. Check your internet and try again.";

/// Optional uses of information, in the server's current words. Off until switched on; a switch
/// moves only when the server has saved it, and one that can't be read shows no switch at all.
class ConsentSwitches extends StatefulWidget {
  const ConsentSwitches({super.key, required this.api, required this.registry});

  final PrivacyApi api;
  final PrivacyRegistry registry;

  @override
  State<ConsentSwitches> createState() => _ConsentSwitchesState();
}

class _ConsentSwitchesState extends State<ConsentSwitches> {
  List<Map<String, dynamic>>? _choices;
  String? _busy;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final body = await widget.api.get('/api/privacy/consent');
      final rows = (body['choices'] as List).cast<Map<String, dynamic>>();
      if (mounted) setState(() => _choices = rows);
    } on PrivacyApiException catch (e) {
      _fail(e.status == 0 ? _noAnswer : "These choices aren't available right now. They stay as they were, and off if you never chose.");
    } catch (_) {
      _fail(_noAnswer);
    }
  }

  void _fail(String text) {
    if (mounted) setState(() => _error = text);
  }

  Future<void> _flip(Map<String, dynamic> c) async {
    final on = c['granted'] != true;
    setState(() {
      _busy = '${c['purpose']}';
      _error = null;
    });
    try {
      await widget.api.post('/api/privacy/consent', {
        'purpose': c['purpose'],
        'granted': on,
        'version': c['version'],
        'platform': defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android',
        'source': 'settings',
      });
      if (mounted) setState(() => c['granted'] = on);
    } on PrivacyApiException catch (e) {
      if (e.code == 'disclosure_changed') {
        await _load();
        _fail('This text has changed. Read it again, then choose.');
      } else {
        _fail(e.status == 0 ? _noAnswer : "Couldn't save that. Try again.");
      }
    } catch (_) {
      _fail(_noAnswer);
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final choices = _choices;
    final muted = privacyMuted(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (choices != null)
          _Group(
            children: [
              for (final c in choices.where((c) => c['inUse'] == true))
                SwitchListTile(
                  key: Key('consent-${c['purpose']}'),
                  value: c['granted'] == true,
                  onChanged: _busy != null ? null : (_) => _flip(c),
                  title: Text('${c['title']}', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                  subtitle: Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      '${c['summary']} ${c['detail']}\nWhen off: ${c['whenOff']}',
                      style: TextStyle(fontSize: 13, height: 1.45, color: muted),
                    ),
                  ),
                ),
            ],
          )
        else if (_error == null)
          const Padding(
            padding: EdgeInsets.all(16),
            child: Center(child: CircularProgressIndicator()),
          ),
        if (_error != null) ...[
          _ErrorText(_error!),
          if (choices == null)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(key: const Key('consent-retry'), onPressed: _load, child: const Text('Try again')),
            ),
        ],
        for (final c in widget.registry.consents.where((c) => !c.inUse))
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 8, 4, 0),
            child: Text('${c.title}: ${c.summary}', style: TextStyle(fontSize: 12.5, height: 1.45, color: muted)),
          ),
      ],
    );
  }
}

class _ErrorText extends StatelessWidget {
  const _ErrorText(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(4, 8, 4, 0),
    child: Semantics(
      liveRegion: true,
      child: Text(
        text,
        style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: Theme.of(context).colorScheme.error),
      ),
    ),
  );
}

const _months = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December',
];

String _indiaDay(String iso) {
  final d = DateTime.parse(iso).toUtc().add(const Duration(hours: 5, minutes: 30));
  return '${d.day} ${_months[d.month - 1]} ${d.year}';
}

/// A copy of the person's information, and closing the account.
class AccountData extends StatefulWidget {
  const AccountData({super.key, required this.api, required this.customer, required this.saveExport});

  final PrivacyApi api;
  final bool customer;
  final SaveExport saveExport;

  @override
  State<AccountData> createState() => _AccountDataState();
}

class _AccountDataState extends State<AccountData> {
  Map<String, dynamic>? _request;
  String? _busy;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final body = await widget.api.get('/api/privacy/deletion');
      if (mounted) setState(() => _request = body['request'] as Map<String, dynamic>?);
    } catch (_) {
      // Shown as no request; asking again answers with the one that exists.
    }
  }

  String _problem(PrivacyApiException e) => switch (e) {
    PrivacyApiException(status: 0) => _noAnswer,
    PrivacyApiException(status: 429) => 'Too many tries. Wait a while and try again.',
    PrivacyApiException(code: 'order_in_progress') =>
      'You have an order on the way. Ask again once it has been delivered or cancelled.',
    PrivacyApiException(code: 'admin_account') => 'An admin account is closed by another admin, from Admin → Team.',
    PrivacyApiException(code: 'not_ready') || PrivacyApiException(status: 404) =>
      "This isn't available yet. Contact support and we will do it for you.",
    _ => "Couldn't do that. Try again.",
  };

  Future<void> _run(String kind, Future<void> Function() work) async {
    setState(() {
      _busy = kind;
      _error = null;
    });
    try {
      await work();
    } on PrivacyApiException catch (e) {
      if (mounted) setState(() => _error = _problem(e));
    } catch (e) {
      debugPrint('privacy $kind: $e');
      if (mounted) setState(() => _error = "Couldn't do that. Try again.");
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _download() => _run('export', () async {
    final body = await widget.api.get('/api/privacy/export');
    await widget.saveExport('my-deligro-information.json', const JsonEncoder.withIndent('  ').convert(body));
  });

  Future<void> _close() async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: const Text('Close your account?'),
        content: Text(
          widget.customer
              ? "After a waiting time your details are erased and can't be brought back. If you have wallet points, Deligro contacts you about them first."
              : 'Deligro will look at your request and contact you.',
        ),
        actions: [
          TextButton(
            key: const Key('close-account-keep'),
            onPressed: () => Navigator.pop(d, false),
            child: const Text('Keep it'),
          ),
          TextButton(
            key: const Key('close-account-confirm'),
            onPressed: () => Navigator.pop(d, true),
            child: Text('Close it', style: TextStyle(color: Theme.of(d).colorScheme.error)),
          ),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    await _run('delete', () async {
      final body = await widget.api.post('/api/privacy/deletion', {
        'confirm': true,
        'platform': defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android',
      });
      if (mounted) setState(() => _request = body['request'] as Map<String, dynamic>?);
    });
  }

  Future<void> _keep() => _run('cancel', () async {
    await widget.api.delete('/api/privacy/deletion');
    if (mounted) setState(() => _request = null);
  });

  @override
  Widget build(BuildContext context) {
    final muted = privacyMuted(context);
    final error = Theme.of(context).colorScheme.error;
    final status = _request?['status'];
    final open = status == 'scheduled' || status == 'in_review';
    final due = _request?['dueAt'] as String?;
    final note = _request?['note'] as String?;
    Widget block(String title, List<String> lines, Widget button) => Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
          for (final l in lines) ...[
            const SizedBox(height: 4),
            Text(l, style: TextStyle(fontSize: 13.5, height: 1.45, color: muted)),
          ],
          const SizedBox(height: 12),
          button,
        ],
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _Group(
          children: [
            block(
              'Download my information',
              const ['A file with what Deligro holds in your account.'],
              OutlinedButton(
                key: const Key('privacy-export'),
                onPressed: _busy != null ? null : _download,
                child: Text(_busy == 'export' ? 'Preparing…' : 'Download'),
              ),
            ),
            if (open)
              block(
                'Close my account',
                [
                  due != null
                      ? 'Your account will be erased on ${_indiaDay(due)}. Until then you can change your mind.'
                      : 'Deligro is looking at your request and will contact you.',
                ],
                OutlinedButton(
                  key: const Key('privacy-keep-account'),
                  onPressed: _busy != null ? null : _keep,
                  child: const Text('Keep my account'),
                ),
              )
            else
              block(
                'Close my account',
                [
                  widget.customer
                      ? 'Erases your name, number, photo, saved addresses and messages. Past orders stay as payment records, without your name or address.'
                      : 'Deligro settles any open money and cash with you first, then closes the account.',
                  if (status == 'refused' && note != null) 'Your last request was not done: $note',
                ],
                OutlinedButton(
                  key: const Key('privacy-close-account'),
                  style: OutlinedButton.styleFrom(foregroundColor: error),
                  onPressed: _busy != null ? null : _close,
                  child: Text(_busy == 'delete' ? 'Sending…' : 'Close my account'),
                ),
              ),
          ],
        ),
        if (_error != null) _ErrorText(_error!),
      ],
    );
  }
}
