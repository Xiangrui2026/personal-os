import React, {useEffect, useRef, useState} from 'react';
import {AppRegistry, BackHandler, NativeModules, Text, TouchableOpacity, View} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {WebView} from 'react-native-webview';

const site='https://os.shitpool.click/';
const iam='https://iam.shitpool.click/';
const allowed=url=>url.startsWith(site)||url.startsWith(iam);

function PersonalOS(){
 const web=useRef(null),back=useRef(false);
 const [key,setKey]=useState(0)
 useEffect(()=>{
  const listener=BackHandler.addEventListener('hardwareBackPress',()=>{
   if(!back.current)return false;
   web.current?.goBack();return true;
  });
  return ()=>listener.remove();
 },[])
 return <SafeAreaProvider>
  <SafeAreaView style={{flex:1, backgroundColor:'#fff'}}>
   <WebView ref={web} key={key} source={{uri:site}} originWhitelist={['*']}
    onShouldStartLoadWithRequest={r=>allowed(r.url)}
    allowFileAccess={false} mixedContentMode="never" thirdPartyCookiesEnabled={false}
    javaScriptCanOpenWindowsAutomatically={false}
    onNavigationStateChange={s=>{back.current=s.canGoBack}}
    onMessage={({nativeEvent:e})=>{
     if(e.url.startsWith(site)&&e.data.length<65536)NativeModules.Agenda.update(e.data)
    }}
    renderError={()=><View style={{flex:1,justifyContent:'center',alignItems:'center'}}>
     <Text>当前无法连接到工作空间</Text>
     <TouchableOpacity style={{padding:20}} onPress={()=>setKey(k=>k+1)}><Text style={{color:'#245ee7'}}>重新连接</Text></TouchableOpacity>
    </View>}
    onRenderProcessGone={()=>setKey(k=>k+1)}
   />
  </SafeAreaView>
 </SafeAreaProvider>
}
AppRegistry.registerComponent('PersonalOS',()=>PersonalOS);
