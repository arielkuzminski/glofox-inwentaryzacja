import json,sys,urllib.request
tok=open('tok.txt').read().strip()
H={'authorization':'Bearer '+tok,'x-glofox-branch-id':'6731f59489dbd5ea4e00677c','x-glofox-source':'dashboard','accept':'application/json','content-type':'application/json;charset=UTF-8','origin':'https://app.glofox.com','user-agent':'Mozilla/5.0'}
def req(url,data=None):
    r=urllib.request.Request(url,data=json.dumps(data).encode() if data is not None else None,headers=H,method='POST' if data is not None else 'GET')
    with urllib.request.urlopen(r) as x: return json.load(x)
def live():
    return {it['Product']['_id']:it['Product'] for it in req('https://app.glofox.com/products/listview/1/9999/null/1')}
plan=json.load(open('plan.json'))
mode=sys.argv[1]
sel=[p for p in plan if (p[0].endswith('951389'))==(mode=='test')]
L=live(); ok=0
for ean,pid,name,cur,qty in sel:
    p=json.loads(json.dumps(L[pid]))
    if p['presentations'][0]['stock']!=cur: print('UWAGA stan zmienil sie od planu',ean,cur,'->',p['presentations'][0]['stock'])
    before=json.loads(json.dumps(p)); p['presentations'][0]['stock']=qty
    resp=req('https://app.glofox.com/products/upsert',p)
    ok+=1; print('zapisano',ean,cur,'->',qty)
after=live()
bad=0
for ean,pid,name,cur,qty in sel:
    a=after[pid]; b=L[pid]
    s=a['presentations'][0]['stock']
    ka={k:v for k,v in a.items() if k!='modified'}; kb={k:v for k,v in b.items() if k!='modified'}
    kb['presentations'][0]['stock']=qty
    if s!=qty or ka!=kb: bad+=1; print('ROZBIEZNOSC',ean,s,qty)
print('zapisanych',ok,'rozbieznosci',bad)
