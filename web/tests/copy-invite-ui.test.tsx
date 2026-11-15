// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('@/app/actions',()=>({createGroup:vi.fn(),joinGroup:vi.fn(),renameGroup:vi.fn(),signIn:vi.fn(),signUp:vi.fn(),updateProfile:vi.fn()}));
import { CopyInvite } from '@/components/Forms';
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('provides a selectable link when clipboard copying is blocked',async()=>{
  vi.stubGlobal('navigator',{clipboard:{writeText:vi.fn().mockRejectedValue(new Error('denied'))}});
  render(<CopyInvite code="private-code" url="https://slide.test/join?code=private-code"/>);
  fireEvent.click(screen.getByRole('button',{name:'Copy invite link'}));
  await waitFor(()=>expect(screen.getByRole('textbox',{name:'Invite link'})).toBeTruthy());
  expect((screen.getByRole('textbox',{name:'Invite link'}) as HTMLInputElement).value).toBe('https://slide.test/join?code=private-code');
  expect(screen.getByRole('status').textContent).toContain('Clipboard access is unavailable');
});
