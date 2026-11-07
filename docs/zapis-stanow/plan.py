import json,re,csv
live={}
for it in json.load(open('list.json')):
    p=it['Product']; e=re.findall(r'\b\d{13}\b',p['name'])
    if e: live[e[0]]=p
rows=list(csv.reader(open('/mnt/c/Users/admin/Downloads/oshee-inwentaryzacja-marty.csv',encoding='utf-8-sig'),delimiter=';'))[1:]
plan=[]
for r in rows:
    ean,qty=r[0],int(r[2])
    if ean not in live: print('POMIJAM (brak w Glofox):',ean,r[1],qty); continue
    p=live[ean]; pres=p['presentations']
    if len(pres)!=1: print('POMIJAM (wiele prezentacji):',ean); continue
    cur=pres[0]['stock']; plan.append((ean,p['_id'],p['name'],cur,qty))
    print(f"{ean} {cur:>4} -> {qty:>3}  {'' if cur==qty else 'ZMIANA'}  {p['name'][:50]}")
json.dump(plan,open('plan.json','w'))
print(len(plan),'do zapisu,',sum(1 for x in plan if x[3]!=x[4]),'faktycznych zmian')
