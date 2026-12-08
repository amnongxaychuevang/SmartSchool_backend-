import bcrypt from 'bcryptjs';

const fail = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });

export interface MyProfileChanges {
  fullNameLo?: string;
  fullNameEn?: string;
  /** "+856 20 XXXX XXXX"; null clears it. */
  phoneNumber?: string | null;
  /** null clears it. */
  email?: string | null;
  /** Needed only when the phone or email (the login names) change. */
  currentPassword?: string;
}

/**
 * A signed-in user edits their own details: names, phone, email — any of them.
 * Phone and email are login names, so changing either asks for the current password,
 * must leave at least one of them, and may not take one another account uses.
 * A parent always keeps a phone (it is how the school reaches them).
 */
class UpdateMyProfileUseCase {
  userRepository: any;

  constructor(userRepository) {
    this.userRepository = userRepository;
  }

  async execute(userId: number, changes: MyProfileChanges) {
    const user = await this.userRepository.findById(userId);
    if (!user || !user.passwordHash) throw fail('User not found', 404);

    const updates: Record<string, unknown> = {};
    if (changes.fullNameLo !== undefined && changes.fullNameLo !== user.fullNameLo) updates.fullNameLo = changes.fullNameLo;
    if (changes.fullNameEn !== undefined && changes.fullNameEn !== user.fullNameEn) updates.fullNameEn = changes.fullNameEn;
    if (changes.phoneNumber !== undefined && changes.phoneNumber !== (user.phoneNumber ?? null)) updates.phoneNumber = changes.phoneNumber;
    if (changes.email !== undefined && changes.email !== (user.email ?? null)) updates.email = changes.email;
    if (!Object.keys(updates).length) return;

    const loginChanged = 'phoneNumber' in updates || 'email' in updates;
    if (loginChanged) {
      if (!changes.currentPassword) throw fail('Enter your current password to change your phone or email', 400);
      // 400, not 401: a 401 would make the client think the session expired.
      if (!(await bcrypt.compare(changes.currentPassword, user.passwordHash))) throw fail('Current password is incorrect', 400);

      const phone = 'phoneNumber' in updates ? updates.phoneNumber : user.phoneNumber;
      const email = 'email' in updates ? updates.email : user.email;
      if (!phone && !email) throw fail('A phone number or an email is required', 400);
      if (!phone && user.role === 'parent') throw fail('A phone number is required', 400);

      if (updates.phoneNumber) {
        const owner = await this.userRepository.findByPhoneNumber(updates.phoneNumber);
        if (owner && owner.userId !== userId) throw fail('This phone number is already in use', 409);
      }
      if (updates.email) {
        const owner = await this.userRepository.findByEmail(updates.email);
        if (owner && owner.userId !== userId) throw fail('This email is already in use', 409);
      }
    }

    try {
      await this.userRepository.update(userId, updates);
    } catch (err) {
      // Another account took the phone/email between the check and the update.
      if ((err as { code?: string }).code === 'P2002') throw fail('This phone number or email is already in use', 409);
      throw err;
    }
  }
}

export default UpdateMyProfileUseCase;
