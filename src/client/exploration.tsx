import React,{lazy,Suspense} from 'react';
import {FiArrowLeft,FiRefreshCw} from 'react-icons/fi';

const Explorer=lazy(()=>import('./explorer'));
type Props=React.ComponentProps<typeof Explorer>;

export class Exploration extends React.Component<Props,{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    if(this.state.failed)return <section className="map-entry-recovery" role="alert">
      <div>
        <h2>地图暂时无法打开</h2>
        <p>请检查网络后重试，或先返回地球查看城市天气。</p>
        <button type="button" onClick={()=>location.reload()}><FiRefreshCw/>重新加载</button>
        <button type="button" onClick={this.props.onExit}><FiArrowLeft/>返回地球</button>
      </div>
    </section>;
    return <Suspense fallback={<div role="status" className="explorer-loading">正在加载探索地图…</div>}>
      <Explorer {...this.props}/>
    </Suspense>;
  }
}
