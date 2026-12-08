import webPushService from '../../infrastructure/notifications/WebPushService';
import pushSubscriptionRepository from '../../infrastructure/repositories/PushSubscriptionRepository';

/** Phones sign up here for notifications while EduSmart is closed. */
class PushController {
  publicKey(req, res) {
    res.json({ success: true, data: { publicKey: webPushService.publicKey() } });
  }

  async subscribe(req, res, next) {
    try {
      if (!webPushService.publicKey()) {
        return res.status(503).json({ success: false, message: 'Push notifications are not set up on this server' });
      }
      const { endpoint, keys } = req.body;
      await pushSubscriptionRepository.save(req.user.userId, {
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        userAgent: req.get('user-agent') ?? null,
      });
      res.json({ success: true, data: null });
    } catch (error) {
      next(error);
    }
  }

  async unsubscribe(req, res, next) {
    try {
      await pushSubscriptionRepository.remove(req.user.userId, req.body.endpoint);
      res.json({ success: true, data: null });
    } catch (error) {
      next(error);
    }
  }
}

export default new PushController();
