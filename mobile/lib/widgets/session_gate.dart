import 'package:flutter/material.dart';
import 'package:otopiyasa/screens/login_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';

/// Bağlantıyla (teklif e-postası, radar bildirimi) açılan ve oturum isteyen ekranlar için kapı. Uygulama bağlantıyla soğuk
/// açıldığında ilk ekran oturum geri yüklenmeden kurulur: önce o beklenir. [requireLogin] ise giriş yoksa giriş istenir,
/// giriş yapılınca asıl ekran açılır (ekranın kendisi oturumsuz isteği "hata" diye gösteriyordu).
class SessionGate extends StatefulWidget {
  const SessionGate({super.key, required this.title, required this.builder, this.requireLogin = true});

  final String title;
  final WidgetBuilder builder;
  final bool requireLogin;

  @override
  State<SessionGate> createState() => _SessionGateState();
}

class _SessionGateState extends State<SessionGate> {
  final _api = ApiService();
  late final Future<void> _ready = _api.sessionReady();

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<void>(
      future: _ready,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return Scaffold(
            appBar: AppBar(title: Text(widget.title)),
            body: const Center(child: CircularProgressIndicator()),
          );
        }
        if (!widget.requireLogin) return widget.builder(context);
        return ValueListenableBuilder<int>(
          valueListenable: _api.authRevision,
          builder: (context, _, _) => _api.isLoggedIn ? widget.builder(context) : _loginPrompt(context),
        );
      },
    );
  }

  Widget _loginPrompt(BuildContext context) {
    final c = AppColors.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(24, 64, 24, 24),
        children: [
          Icon(Icons.lock_outline, size: 48, color: c.faint),
          const SizedBox(height: 12),
          const Text(
            'Bu sayfayı görmek için giriş yap',
            textAlign: TextAlign.center,
            style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16),
          ),
          const SizedBox(height: 20),
          FilledButton(
            onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const LoginScreen())),
            style: FilledButton.styleFrom(
              backgroundColor: AppTheme.accent,
              foregroundColor: const Color(0xFF041018),
              minimumSize: const Size.fromHeight(48),
            ),
            child: const Text('Giriş yap'),
          ),
        ],
      ),
    );
  }
}
