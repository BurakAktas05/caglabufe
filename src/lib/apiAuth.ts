'use client';

import { auth } from '@/lib/firebase';

async function getCurrentUserToken(): Promise<string> {
  if (auth.currentUser) {
    return auth.currentUser.getIdToken();
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Bu işlem için Google veya SMS ile doğrulanmış giriş yapmalısınız.'));
    }, 3500);

    const unsubscribe = auth.onAuthStateChanged(
      (user) => {
        clearTimeout(timer);
        unsubscribe();
        if (user) {
          user.getIdToken().then(resolve, reject);
        } else {
          reject(new Error('Bu işlem için Google veya SMS ile doğrulanmış giriş yapmalısınız.'));
        }
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export async function authenticatedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const token = await getCurrentUserToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}
