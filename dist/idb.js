// All callers attach completion handlers before issuing writes.
export const request=r=>new Promise((resolve,reject)=>{
 r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
});
export const finished=tx=>new Promise((resolve,reject)=>{
 tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('本地保存已中止'));tx.onerror=()=>{};
});
