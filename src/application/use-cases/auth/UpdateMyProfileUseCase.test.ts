import { describe, it, expect, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import UpdateMyProfileUseCase from './UpdateMyProfileUseCase';

const PHONE = '+856 20 5551 1000';
const NEW_PHONE = '+856 20 5551 9999';

async function setup({ role = 'parent', owner = null as { userId: number } | null } = {}) {
  const passwordHash = await bcrypt.hash('secret1', 4);
  const repo = {
    findById: vi.fn().mockResolvedValue({ userId: 1, role, fullNameLo: 'ກ', fullNameEn: 'A', phoneNumber: PHONE, email: 'a@x.la', passwordHash }),
    findByPhoneNumber: vi.fn().mockResolvedValue(owner),
    findByEmail: vi.fn().mockResolvedValue(owner),
    update: vi.fn().mockResolvedValue({}),
  };
  return { repo, useCase: new UpdateMyProfileUseCase(repo) };
}

describe('UpdateMyProfileUseCase', () => {
  it('changes names without asking for the password', async () => {
    const { repo, useCase } = await setup();
    await useCase.execute(1, { fullNameLo: 'ຂ', fullNameEn: 'B' });
    expect(repo.update).toHaveBeenCalledWith(1, { fullNameLo: 'ຂ', fullNameEn: 'B' });
  });

  it('asks for the password when the phone changes', async () => {
    const { repo, useCase } = await setup();
    await expect(useCase.execute(1, { phoneNumber: NEW_PHONE })).rejects.toMatchObject({ statusCode: 400 });
    await expect(useCase.execute(1, { phoneNumber: NEW_PHONE, currentPassword: 'nope' })).rejects.toMatchObject({ statusCode: 400 });
    expect(repo.update).not.toHaveBeenCalled();
    await useCase.execute(1, { phoneNumber: NEW_PHONE, currentPassword: 'secret1' });
    expect(repo.update).toHaveBeenCalledWith(1, { phoneNumber: NEW_PHONE });
  });

  it('refuses a phone or email another account uses', async () => {
    const { useCase } = await setup({ owner: { userId: 2 } });
    await expect(useCase.execute(1, { phoneNumber: NEW_PHONE, currentPassword: 'secret1' })).rejects.toMatchObject({ statusCode: 409 });
    await expect(useCase.execute(1, { email: 'b@x.la', currentPassword: 'secret1' })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('keeps a parent\'s phone, and some login for everyone', async () => {
    const parent = await setup();
    await expect(parent.useCase.execute(1, { phoneNumber: null, currentPassword: 'secret1' })).rejects.toMatchObject({ statusCode: 400 });
    const teacher = await setup({ role: 'teacher' });
    await teacher.useCase.execute(1, { phoneNumber: null, currentPassword: 'secret1' });
    expect(teacher.repo.update).toHaveBeenCalledWith(1, { phoneNumber: null });
    await expect(teacher.useCase.execute(1, { phoneNumber: null, email: null, currentPassword: 'secret1' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('does nothing when nothing changed', async () => {
    const { repo, useCase } = await setup();
    await useCase.execute(1, { phoneNumber: PHONE, email: 'a@x.la', fullNameLo: 'ກ' });
    expect(repo.update).not.toHaveBeenCalled();
  });
});
