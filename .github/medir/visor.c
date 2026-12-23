// Abre una pagina con el WebKit que va dentro del AppImage y avisa si se cae.
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
static void *G,*W; static int caido=0;
#define F(l,r,n,...) r (*n)(__VA_ARGS__)=dlsym(l,#n)
static void cae(void*v,int r,void*d){caido=1;printf("  >> PROCESO WEB CAIDO (motivo %d)\n",r);fflush(stdout);}
static void tit(void*v,void*p,void*d){F(W,const char*,webkit_web_view_get_title,void*);const char*t=webkit_web_view_get_title(v);if(t&&*t){printf("  pagina: %s\n",t);fflush(stdout);}}
static int fin(void*d){F(G,void,gtk_main_quit,void);gtk_main_quit();return 0;}
int main(int c,char**a){
  G=dlopen("libgtk-3.so.0",RTLD_NOW|RTLD_GLOBAL);W=dlopen("libwebkit2gtk-4.1.so.0",RTLD_NOW|RTLD_GLOBAL);
  if(!G||!W){printf("no carga: %s\n",dlerror());return 3;}
  F(G,void,gtk_init,void*,void*);F(G,void*,gtk_window_new,int);F(G,void,gtk_window_set_default_size,void*,int,int);
  F(G,void,gtk_container_add,void*,void*);F(G,void,gtk_widget_show_all,void*);F(G,void,gtk_main,void);
  F(G,unsigned long,g_signal_connect_data,void*,const char*,void*,void*,void*,int);F(G,unsigned,g_timeout_add,unsigned,void*,void*);
  F(W,void*,webkit_web_view_new,void);F(W,void*,webkit_web_view_get_settings,void*);F(W,void,webkit_settings_set_enable_media,void*,int);F(W,void,webkit_web_view_load_uri,void*,const char*);
  gtk_init(0,0);void*w=gtk_window_new(0);gtk_window_set_default_size(w,1280,800);void*v=webkit_web_view_new();
  if(atoi(a[2])==0)webkit_settings_set_enable_media(webkit_web_view_get_settings(v),0);
  g_signal_connect_data(v,"web-process-terminated",cae,0,0,0);g_signal_connect_data(v,"notify::title",tit,0,0,0);
  gtk_container_add(w,v);gtk_widget_show_all(w);webkit_web_view_load_uri(v,a[1]);g_timeout_add(atoi(a[3])*1000,fin,0);gtk_main();
  printf("  resultado: %s\n",caido?"SE CAE":"aguanta");return caido;}
