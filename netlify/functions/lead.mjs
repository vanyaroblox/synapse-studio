export default async function handle(request) {
  const fail = status => Response.json({ok:false},{status});
  if(request.method !== 'POST') return fail(405);
  const origin = request.headers.get('origin');
  if(origin && origin !== new URL(request.url).origin) return fail(403);
  if(!request.headers.get('content-type')?.startsWith('application/json')) return fail(415);
  const body = await request.text();
  if(body.length > 4096) return fail(413);
  try {
    const response = await fetch('https://synapse-studio-dnp.pages.dev/api/lead', {
      method:'POST', headers:{'content-type':'application/json'}, body,
      redirect:'error', signal:AbortSignal.timeout(12500)
    });
    if(!response.ok) return fail(response.status);
    const {ok,url} = await response.json();
    if(!ok || !/^https:\/\/t\.me\/SynapseSofiaBot\?start=[a-f0-9]{64}$/i.test(url)) return fail(502);
    return Response.json({ok:true,url},{headers:{'Cache-Control':'no-store'}});
  } catch { return fail(503); }
}
