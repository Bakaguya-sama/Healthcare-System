import { BadRequestException } from '@nestjs/common';
import { UsersService } from './users.service';
import {
  DoctorVerificationStatus,
  UserRole,
} from '../../../../core/domain/user.enums';

describe('UsersService doctor verification documents update', () => {
  const oldUrl =
    'https://res.cloudinary.com/demo/raw/upload/v1700000000/healthcare/doctors/verification/doc-1/old.pdf';
  const newUrl =
    'https://res.cloudinary.com/demo/raw/upload/v1700000001/healthcare/doctors/verification/doc-1/new.pdf';

  function setup(initialDocs = [oldUrl]) {
    const existingDoctorProfile = {
      specialty: 'Cardiology',
      workplace: 'General Hospital',
      experienceYears: 5,
      verificationStatus: DoctorVerificationStatus.APPROVED,
      verificationDocuments: initialDocs,
    };
    const existingUser = {
      _id: 'doc-1',
      role: UserRole.DOCTOR,
      doctorProfile: {
        ...existingDoctorProfile,
        toObject: () => ({ ...existingDoctorProfile }),
      },
    };

    const select = jest.fn().mockImplementation(async () => ({
      ...existingUser,
    }));
    const userModel = {
      findById: jest.fn().mockResolvedValue(existingUser),
      findOneAndUpdate: jest.fn().mockReturnValue({ select }),
      exists: jest.fn().mockResolvedValue(null),
    };
    const cloudinaryService = {
      uploadFile: jest.fn().mockResolvedValue({
        publicId: 'healthcare/doctors/verification/doc-1/new.pdf',
        secureUrl: newUrl,
      }),
      ownedRawUploadId: jest.fn((url: string) => url.split('/v1700000000/')[1]),
      deleteFile: jest.fn().mockResolvedValue(undefined),
    };
    const usersCache = {
      invalidateDoctorDirectory: jest.fn().mockResolvedValue(undefined),
    };

    const service = new UsersService(
      userModel as never,
      cloudinaryService as never,
      usersCache as never,
    );

    return { service, userModel, cloudinaryService, usersCache };
  }

  const file = {
    originalname: 'document.pdf',
    mimetype: 'application/pdf',
    size: 3,
    buffer: Buffer.from('pdf'),
  } as Express.Multer.File;

  it('does not write the doctor subdocument for an unrelated profile change', async () => {
    const { service, userModel, cloudinaryService } = setup();
    await service.update('doc-1', { isOnline: true });
    expect(userModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'doc-1' },
      { $set: { isOnline: true } },
      { new: true },
    );
    expect(cloudinaryService.deleteFile).not.toHaveBeenCalled();
  });

  it('appends uploaded files while matching the previous list', async () => {
    const { service, userModel } = setup();
    await service.update('doc-1', {}, [file]);
    expect(userModel.findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: 'doc-1',
        role: UserRole.DOCTOR,
        'doctorProfile.verificationDocuments': [oldUrl],
      },
      { $set: { 'doctorProfile.verificationDocuments': [oldUrl, newUrl] } },
      { new: true },
    );
  });

  it('rejects foreign retained URLs before uploading and rejects conflicting aliases', async () => {
    const { service, cloudinaryService } = setup();
    await expect(
      service.update('doc-1', { existingVerificationDocuments: [newUrl] }, [
        file,
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update('doc-1', {
        existingVerificationDocuments: [],
        verificationDocuments: [oldUrl],
      }),
    ).rejects.toThrow('Conflicting retained verification documents');
    expect(cloudinaryService.uploadFile).not.toHaveBeenCalled();
  });

  it('removes old files after the profile write, even if cleanup fails', async () => {
    const { service, userModel, cloudinaryService } = setup();
    cloudinaryService.deleteFile.mockRejectedValueOnce(
      new Error('storage error'),
    );
    await expect(
      service.update('doc-1', { existingVerificationDocuments: [] }),
    ).resolves.toBeDefined();
    expect(cloudinaryService.deleteFile).toHaveBeenCalledWith(
      'healthcare/doctors/verification/doc-1/old.pdf',
      'document',
      true,
    );
    expect(userModel.findOneAndUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      cloudinaryService.deleteFile.mock.invocationCallOrder[0],
    );
  });

  it.each(['stale', 'error'])(
    'cleans up only the new upload on a %s profile write',
    async (failure) => {
      const { service, userModel, cloudinaryService } = setup();
      const select = jest.fn();
      if (failure === 'stale') select.mockResolvedValue(null);
      else select.mockRejectedValue(new Error('database failed'));
      userModel.findOneAndUpdate.mockReturnValueOnce({ select });
      await expect(
        service.update('doc-1', { existingVerificationDocuments: [] }, [file]),
      ).rejects.toThrow();
      expect(cloudinaryService.deleteFile).toHaveBeenCalledTimes(1);
      expect(cloudinaryService.deleteFile).toHaveBeenCalledWith(
        'healthcare/doctors/verification/doc-1/new.pdf',
        'document',
        true,
      );
    },
  );

  it('cleans up the first upload when the second upload fails', async () => {
    const { service, userModel, cloudinaryService } = setup();
    cloudinaryService.uploadFile
      .mockResolvedValueOnce({ secureUrl: newUrl, publicId: 'new-upload' })
      .mockRejectedValueOnce(new Error('upload failed'));
    await expect(service.update('doc-1', {}, [file, file])).rejects.toThrow(
      'upload failed',
    );
    expect(userModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(cloudinaryService.deleteFile).toHaveBeenCalledWith(
      'new-upload',
      'document',
      true,
    );
  });
});
