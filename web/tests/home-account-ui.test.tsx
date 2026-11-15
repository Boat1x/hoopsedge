// @vitest-environment jsdom
import type { AnchorHTMLAttributes } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({viewer:vi.fn()}));
vi.mock('@/lib/data',()=>({getViewer:mocks.viewer,requireViewer:mocks.viewer}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({host:'slide.test'})}));
vi.mock('next/navigation',()=>({redirect:(url:string)=>{throw new Error(`redirect:${url}`);}}));
vi.mock('next/link',()=>({default:(props:AnchorHTMLAttributes<HTMLAnchorElement>)=><a {...props} data-client-navigation="true"/>}));
vi.mock('@/app/actions',()=>({signOut:vi.fn()}));
vi.mock('@/components/Forms',()=>({CopyInvite:()=>null,CreateGroupForm:()=> <p>Create a group</p>,JoinGroupForm:()=> <p>Join a group</p>,ProfileForm:()=> <p>Profile settings</p>,RenameGroupForm:()=>null}));
import Home from '@/app/(home)/page';
import You from '@/app/(home)/you/page';
const viewer={userId:'user-a',email:'reader@example.test',profile:{display_name:'Reader',bankroll:100,kelly_mult:.25},groups:[{id:'group',name:'Friends',members:2,role:'owner',invite_code:'invite'}]};
afterEach(()=>{cleanup();vi.clearAllMocks();});

describe('Home and account destinations',()=>{
  it('offers all four sports before the single advisor action',async()=>{
    mocks.viewer.mockResolvedValue(viewer);render(await Home({searchParams:Promise.resolve({})}));
    const sports=screen.getByRole('navigation',{name:'Choose a sport'}),advisor=screen.getByRole('link',{name:/Build with Slide/});
    expect(sports.querySelectorAll('a')).toHaveLength(4);
    expect(sports.compareDocumentPosition(advisor)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('link',{name:'UFC MMA'}).hasAttribute('data-client-navigation')).toBe(false);
  });
  it('points the picks home at the personal workspaces and saved advisor tickets',async()=>{
    mocks.viewer.mockResolvedValue(viewer);render(await Home({searchParams:Promise.resolve({view:'picks'})}));
    expect(screen.getByRole('link',{name:'NFL Football picks'}).getAttribute('href')).toBe('/nfl?view=picks');
    expect(screen.getByRole('link',{name:/Saved advisor tickets/}).getAttribute('href')).toBe('/advisor#saved-research');
  });
  it('keeps account content independent of NBA data and links directly to saved tickets',async()=>{
    mocks.viewer.mockResolvedValue(viewer);render(await You({searchParams:Promise.resolve({})}));
    expect(screen.getByRole('heading',{level:1,name:'Reader'})).toBeTruthy();
    for(const sport of ['NBA','NHL','NFL'])expect(screen.getByRole('link',{name:new RegExp(`^${sport}`)}).getAttribute('href')).toBe(`/${sport.toLowerCase()}?view=picks#saved-parlays`);
    expect(screen.getByRole('link',{name:/^UFC/}).getAttribute('href')).toBe('/ufc?panel=saves');
    expect(screen.queryByRole('navigation',{name:'Sport'})).toBeNull();
    expect(screen.getByText('Profile and preferences').closest('details')?.open).toBe(false);
  });
  it('opens group management for an invite and keeps onboarding actions visible',async()=>{
    mocks.viewer.mockResolvedValue(viewer);const first=render(await You({searchParams:Promise.resolve({join:'invite'})}));
    expect(screen.getByText('Your groups',{selector:'summary'}).closest('details')?.open).toBe(true);first.unmount();
    mocks.viewer.mockResolvedValue({...viewer,groups:[]});render(await You({searchParams:Promise.resolve({})}));
    expect(screen.getByText('Create a group')).toBeTruthy();expect(screen.getByText('Join a group')).toBeTruthy();
    expect(screen.queryByRole('heading',{name:'Your saved picks'})).toBeNull();
  });
});
