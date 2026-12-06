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
      findByIdAndUpdate: jest.fn().mockReturnValue({ select }),
    };
    const cloudinaryService = {
      uploadMultiple: jest.fn(),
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

  it('preserves existing verificationDocuments and status when updating unrelated fields like isOnline', async () => {
    const { service, userModel, cloudinaryService, usersCache } = setup();

    await service.update('doc-1', { isOnline: true });

    expect(cloudinaryService.deleteFile).not.toHaveBeenCalled();
    expect(cloudinaryService.uploadMultiple).not.toHaveBeenCalled();
    expect(userModel.findByIdAndUpdate).toHaveBeenCalledWith(
      'doc-1',
      expect.objectContaining({
        isOnline: true,
        doctorProfile: expect.objectContaining({
          verificationStatus: DoctorVerificationStatus.APPROVED,
          verificationDocuments: [oldUrl],
        }),
      }),
      { new: true },
    );
    expect(usersCache.invalidateDoctorDirectory).toHaveBeenCalledTimes(1);
  });

  it('keeps both old and newly added document URLs while preserving approved status', async () => {
    const { service, userModel, cloudinaryService } = setup();

    await service.update('doc-1', {
      existingVerificationDocuments: [oldUrl, newUrl],
    });

    expect(cloudinaryService.deleteFile).not.toHaveBeenCalled();
    expect(userModel.findByIdAndUpdate).toHaveBeenCalledWith(
      'doc-1',
      expect.objectContaining({
        doctorProfile: expect.objectContaining({
          verificationStatus: DoctorVerificationStatus.APPROVED,
          verificationDocuments: [oldUrl, newUrl],
        }),
      }),
      { new: true },
    );
  });

  it('deletes only removed document URLs from Cloudinary when existingVerificationDocuments excludes oldUrl', async () => {
    const { service, userModel, cloudinaryService } = setup();

    await service.update('doc-1', {
      existingVerificationDocuments: [newUrl],
    });

    expect(cloudinaryService.deleteFile).toHaveBeenCalledTimes(1);
    expect(cloudinaryService.deleteFile).toHaveBeenCalledWith(
      'healthcare/doctors/verification/doc-1/old.pdf',
      'document',
    );
    expect(userModel.findByIdAndUpdate).toHaveBeenCalledWith(
      'doc-1',
      expect.objectContaining({
        doctorProfile: expect.objectContaining({
          verificationDocuments: [newUrl],
        }),
      }),
      { new: true },
    );
  });

  it('deletes all old document URLs when existingVerificationDocuments is explicitly cleared to []', async () => {
    const { service, userModel, cloudinaryService } = setup();

    await service.update('doc-1', {
      existingVerificationDocuments: [],
    });

    expect(cloudinaryService.deleteFile).toHaveBeenCalledTimes(1);
    expect(cloudinaryService.deleteFile).toHaveBeenCalledWith(
      'healthcare/doctors/verification/doc-1/old.pdf',
      'document',
    );
    expect(userModel.findByIdAndUpdate).toHaveBeenCalledWith(
      'doc-1',
      expect.objectContaining({
        doctorProfile: expect.objectContaining({
          verificationDocuments: [],
        }),
      }),
      { new: true },
    );
  });

  it('rejects non-document MIME types on newFilesToUpload without deleting existing documents', async () => {
    const { service, userModel, cloudinaryService } = setup();

    await expect(
      service.update('doc-1', {}, [
        {
          originalname: 'photo.jpg',
          mimetype: 'image/jpeg',
          size: 1024,
          buffer: Buffer.from('jpg'),
        } as Express.Multer.File,
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(cloudinaryService.uploadMultiple).not.toHaveBeenCalled();
    expect(cloudinaryService.deleteFile).not.toHaveBeenCalled();
    expect(userModel.findByIdAndUpdate).not.toHaveBeenCalled();
  });
});

