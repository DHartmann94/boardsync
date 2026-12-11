import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Firestore } from '@angular/fire/firestore';
import { User } from '@angular/fire/auth';

import { UserService } from './user';
import { AuthenticationService } from './authentication';

describe('User', () => {
  let service: UserService;
  const authUser = signal<User | null | undefined>(undefined);

  beforeEach(() => {
    authUser.set(undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthenticationService, useValue: { authUser } },
        { provide: Firestore, useValue: {} },
      ],
    });
    service = TestBed.inject(UserService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('does not load a Firestore profile for an unverified user', () => {
    const getUserById = vi.spyOn(service, 'getUserById');

    authUser.set({ uid: 'unverified-user', emailVerified: false } as User);
    TestBed.tick();

    expect(getUserById).not.toHaveBeenCalled();
  });
});
