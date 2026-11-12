import {it,expect,vi} from 'vitest';
vi.mock('server-only',()=>({}));
import {matchNews} from '../lib/ufc/news-context';
const item=(headline:string,published='2026-11-09T00:00:00Z',url='https://www.espn.com/mma/story/_/id/123')=>({headline,published,links:{web:{href:url}}});
it('matches exact full names and keeps source/observation times',()=>{const rows=matchNews({articles:[item('Jon Jones discusses training')]},['Jon Jones','Alex Pereira'],'2026-11-14T00:00:00Z','2026-11-10T00:00:00Z');expect(rows).toHaveLength(1);expect(rows[0].observedAt).toBe('2026-11-10T00:00:00Z')});
it('does not mistake surnames, post-cutoff news, stale stories or arbitrary links for evidence',()=>{const data={articles:[item('Jones is ready'),item('Jon Jones wins','2026-11-15T00:00:00Z'),item('Jon Jones talks','2026-01-01T00:00:00Z'),item('Jon Jones talks','2026-11-09T00:00:00Z','https://evil.test/post')]};expect(matchNews(data,['Jon Jones'],'2026-11-14T00:00:00Z','2026-11-10T00:00:00Z')).toEqual([])});
