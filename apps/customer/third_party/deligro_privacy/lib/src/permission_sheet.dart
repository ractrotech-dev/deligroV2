import 'package:flutter/material.dart';

import 'disclosure_points.dart';
import 'types.dart';

/// Deligro's own explanation, shown before the phone asks. True for "Enable"; closing it any
/// other way is "Not now".
Future<bool> showPermissionSheet(BuildContext context, PrivacyPermission item) async =>
    await _show(context, _ExplainSheet(item: item)) ?? false;

/// Refused in the phone earlier: how to turn it on. True to open the phone's settings.
Future<bool> showPermissionBlockedSheet(BuildContext context, PrivacyPermission item) async =>
    await _show(context, _BlockedSheet(item: item)) ?? false;

Future<bool?> _show(BuildContext context, Widget child) => showModalBottomSheet<bool>(
  context: context,
  useRootNavigator: true,
  isScrollControlled: true,
  useSafeArea: true,
  builder: (_) => child,
);

class _Frame extends StatelessWidget {
  const _Frame({required this.title, required this.body, required this.actions});

  final String title;
  final List<Widget> body;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) => SafeArea(
    top: false,
    child: Padding(
      padding: const EdgeInsets.fromLTRB(20, 24, 20, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Flexible(
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Semantics(
                    header: true,
                    child: Text(title, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
                  ),
                  const SizedBox(height: 10),
                  ...body,
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          ...actions,
        ],
      ),
    ),
  );
}

class _ExplainSheet extends StatefulWidget {
  const _ExplainSheet({required this.item});

  final PrivacyPermission item;

  @override
  State<_ExplainSheet> createState() => _ExplainSheetState();
}

class _ExplainSheetState extends State<_ExplainSheet> {
  bool _more = false;

  @override
  Widget build(BuildContext context) => _Frame(
    title: widget.item.title,
    body: [
      Text(widget.item.summary, style: const TextStyle(fontSize: 15, height: 1.45)),
      const SizedBox(height: 8),
      if (_more)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: DisclosurePoints(item: widget.item),
        )
      else
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton(
            key: const Key('permission-learn-more'),
            style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(48, 48)),
            onPressed: () => setState(() => _more = true),
            child: const Text('Learn more'),
          ),
        ),
    ],
    actions: [
      FilledButton(
        key: const Key('permission-enable'),
        onPressed: () => Navigator.of(context).pop(true),
        child: const Text('Enable'),
      ),
      const SizedBox(height: 4),
      TextButton(
        key: const Key('permission-not-now'),
        style: TextButton.styleFrom(minimumSize: const Size.fromHeight(48)),
        onPressed: () => Navigator.of(context).pop(false),
        child: const Text('Not now'),
      ),
    ],
  );
}

class _BlockedSheet extends StatelessWidget {
  const _BlockedSheet({required this.item});

  final PrivacyPermission item;

  @override
  Widget build(BuildContext context) => _Frame(
    title: item.capability == DeviceCapability.location
        ? 'Location is off for this app'
        : 'Notifications are off for this app',
    body: [
      Text(
        "Your phone won't ask again until you change it. ${item.alternative}",
        style: const TextStyle(fontSize: 15, height: 1.45),
      ),
      const SizedBox(height: 10),
      Text('To turn it on: ${item.revoke}', style: TextStyle(fontSize: 13.5, height: 1.45, color: privacyMuted(context))),
    ],
    actions: [
      FilledButton(
        key: const Key('permission-open-settings'),
        onPressed: () => Navigator.of(context).pop(true),
        child: const Text('Open settings'),
      ),
      const SizedBox(height: 4),
      TextButton(
        key: const Key('permission-close'),
        style: TextButton.styleFrom(minimumSize: const Size.fromHeight(48)),
        onPressed: () => Navigator.of(context).pop(false),
        child: const Text('Not now'),
      ),
    ],
  );
}
